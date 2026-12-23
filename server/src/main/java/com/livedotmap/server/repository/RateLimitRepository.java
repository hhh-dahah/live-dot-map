package com.livedotmap.server.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
public class RateLimitRepository {
    private final JdbcTemplate jdbcTemplate;
    private final TransactionTemplate transactionTemplate;

    public RateLimitRepository(JdbcTemplate jdbcTemplate, PlatformTransactionManager transactionManager) {
        this.jdbcTemplate = jdbcTemplate;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
    }

    public boolean isBlocked(String bucketKey, int limit, Instant now) {
        List<Integer> counts = jdbcTemplate.query(
                con -> {
                    var ps = con.prepareStatement(
                            "SELECT hit_count FROM rate_limits WHERE bucket_key = ? AND expires_at > ?"
                    );
                    ps.setString(1, bucketKey);
                    JdbcTimeUtils.setInstant(ps, 2, now);
                    return ps;
                },
                (rs, rowNum) -> rs.getInt("hit_count")
        );
        return !counts.isEmpty() && counts.get(0) >= limit;
    }

    /**
     * Atomically increments a counter row (resetting when its window has expired).
     * Uses a single INSERT ... ON DUPLICATE KEY UPDATE so it stays safe under concurrency,
     * concurrent expiry cleanup, and multiple instances in both MySQL 8 and TiDB.
     * Note: expires_at is assigned last so all CASE expressions inspect the old value.
     */
    public void increment(String bucketKey, Instant now, Instant expiresAt) {
        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "INSERT INTO rate_limits (bucket_key, window_start, hit_count, expires_at) " +
                            "VALUES (?, ?, 1, ?) " +
                            "ON DUPLICATE KEY UPDATE " +
                            "hit_count = CASE WHEN expires_at <= ? THEN 1 ELSE hit_count + 1 END, " +
                            "window_start = CASE WHEN expires_at <= ? THEN ? ELSE window_start END, " +
                            "expires_at = CASE WHEN expires_at <= ? THEN ? ELSE expires_at END"
            );
            ps.setString(1, bucketKey);
            JdbcTimeUtils.setInstant(ps, 2, now);
            JdbcTimeUtils.setInstant(ps, 3, expiresAt);
            JdbcTimeUtils.setInstant(ps, 4, now);
            JdbcTimeUtils.setInstant(ps, 5, now);
            JdbcTimeUtils.setInstant(ps, 6, now);
            JdbcTimeUtils.setInstant(ps, 7, now);
            JdbcTimeUtils.setInstant(ps, 8, expiresAt);
            return ps;
        });
    }

    /**
     * Atomically checks the limit and reserves one slot under a row lock, returning
     * a lease carrying the exact window_start so a later release can never decrement
     * a newer window or go below zero. Compatible with MySQL 8 InnoDB and TiDB.
     */
    public Optional<SlotLease> tryAcquire(String bucketKey, int limit, Instant now, Instant expiresAt) {
        Instant truncatedNow = JdbcTimeUtils.truncateMillis(now);
        Instant truncatedExpiresAt = JdbcTimeUtils.truncateMillis(expiresAt);
        for (int attempt = 0; attempt < 3; attempt++) {
            ensureRow(bucketKey, truncatedNow, truncatedExpiresAt);
            Optional<SlotLease> result = transactionTemplate.execute(status -> {
                List<BucketRow> rows = jdbcTemplate.query(
                        con -> {
                            var ps = con.prepareStatement(
                                    "SELECT window_start, hit_count, expires_at " +
                                            "FROM rate_limits WHERE bucket_key = ? FOR UPDATE"
                            );
                            ps.setString(1, bucketKey);
                            return ps;
                        },
                        (rs, rowNum) -> new BucketRow(
                                JdbcTimeUtils.getInstant(rs, "window_start"),
                                rs.getInt("hit_count"),
                                JdbcTimeUtils.getInstant(rs, "expires_at")
                        )
                );
                if (rows.isEmpty()) {
                    // Row was removed concurrently (e.g. expiry cleanup or reset); retry.
                    return null;
                }
                BucketRow row = rows.get(0);
                boolean expired = !row.expiresAt().isAfter(truncatedNow);
                if (expired || row.hitCount() <= 0) {
                    jdbcTemplate.update(con -> {
                        var ps = con.prepareStatement(
                                "UPDATE rate_limits SET hit_count = 1, window_start = ?, expires_at = ? " +
                                        "WHERE bucket_key = ?"
                        );
                        JdbcTimeUtils.setInstant(ps, 1, truncatedNow);
                        JdbcTimeUtils.setInstant(ps, 2, truncatedExpiresAt);
                        ps.setString(3, bucketKey);
                        return ps;
                    });
                    return Optional.of(new SlotLease(bucketKey, truncatedNow));
                }
                if (row.hitCount() >= limit) {
                    return Optional.empty();
                }
                jdbcTemplate.update(
                        "UPDATE rate_limits SET hit_count = hit_count + 1 WHERE bucket_key = ?",
                        bucketKey
                );
                return Optional.of(new SlotLease(bucketKey, row.windowStart()));
            });
            if (result != null) {
                return result;
            }
        }
        return Optional.empty();
    }

    /**
     * Atomically checks the limit and consumes one slot if under the limit.
     * Returns true if allowed, false if the limit has been reached.
     */
    public boolean tryConsume(String bucketKey, int limit, Instant now, Instant expiresAt) {
        return tryAcquire(bucketKey, limit, now, expiresAt).isPresent();
    }

    /**
     * Releases a previously acquired slot without ever dropping hit_count below zero
     * or decrementing a newer window whose window_start has moved on.
     */
    public void release(SlotLease lease, Instant now) {
        if (lease == null) {
            return;
        }
        Instant truncatedNow = JdbcTimeUtils.truncateMillis(now);
        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "UPDATE rate_limits " +
                            "SET hit_count = GREATEST(hit_count - 1, 0) " +
                            "WHERE bucket_key = ? AND window_start = ? AND expires_at > ? AND hit_count > 0"
            );
            ps.setString(1, lease.bucketKey());
            JdbcTimeUtils.setInstant(ps, 2, lease.windowStart());
            JdbcTimeUtils.setInstant(ps, 3, truncatedNow);
            return ps;
        });
    }

    public void reset(String bucketKey) {
        jdbcTemplate.update("DELETE FROM rate_limits WHERE bucket_key = ?", bucketKey);
    }

    public int deleteExpired(Instant now) {
        return jdbcTemplate.update(con -> {
            var ps = con.prepareStatement("DELETE FROM rate_limits WHERE expires_at <= ?");
            JdbcTimeUtils.setInstant(ps, 1, now);
            return ps;
        });
    }

    private void ensureRow(String bucketKey, Instant now, Instant expiresAt) {
        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "INSERT IGNORE INTO rate_limits (bucket_key, window_start, hit_count, expires_at) VALUES (?, ?, 0, ?)"
            );
            ps.setString(1, bucketKey);
            JdbcTimeUtils.setInstant(ps, 2, now);
            JdbcTimeUtils.setInstant(ps, 3, expiresAt);
            return ps;
        });
    }

    public record SlotLease(String bucketKey, Instant windowStart) {
    }

    private record BucketRow(Instant windowStart, int hitCount, Instant expiresAt) {
    }
}
