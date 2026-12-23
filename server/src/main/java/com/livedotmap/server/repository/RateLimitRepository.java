package com.livedotmap.server.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;

@Repository
public class RateLimitRepository {
    private final JdbcTemplate jdbcTemplate;

    public RateLimitRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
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
     * Atomically checks the limit and consumes one slot if under the limit.
     * Returns true if allowed, false if the limit has been reached.
     */
    public boolean tryConsume(String bucketKey, int limit, Instant now, Instant expiresAt) {
        for (int attempt = 0; attempt < 2; attempt++) {
            ensureRow(bucketKey, now, expiresAt);
            int updated = jdbcTemplate.update(con -> {
                var ps = con.prepareStatement(
                        "UPDATE rate_limits " +
                                "SET hit_count = CASE WHEN expires_at <= ? THEN 1 ELSE hit_count + 1 END, " +
                                "window_start = CASE WHEN expires_at <= ? THEN ? ELSE window_start END, " +
                                "expires_at = CASE WHEN expires_at <= ? THEN ? ELSE expires_at END " +
                                "WHERE bucket_key = ? AND (expires_at <= ? OR hit_count < ?)"
                );
                JdbcTimeUtils.setInstant(ps, 1, now);
                JdbcTimeUtils.setInstant(ps, 2, now);
                JdbcTimeUtils.setInstant(ps, 3, now);
                JdbcTimeUtils.setInstant(ps, 4, now);
                JdbcTimeUtils.setInstant(ps, 5, expiresAt);
                ps.setString(6, bucketKey);
                JdbcTimeUtils.setInstant(ps, 7, now);
                ps.setInt(8, limit);
                return ps;
            });
            if (updated == 1) {
                return true;
            }
            Integer exists = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM rate_limits WHERE bucket_key = ?",
                    Integer.class,
                    bucketKey
            );
            if (exists != null && exists > 0) {
                return false;
            }
        }
        return false;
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
}
