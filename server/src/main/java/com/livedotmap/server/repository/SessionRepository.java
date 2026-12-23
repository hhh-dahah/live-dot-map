package com.livedotmap.server.repository;

import com.livedotmap.server.security.AuthenticatedUser;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
public class SessionRepository {
    private final JdbcTemplate jdbcTemplate;

    public SessionRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public void insert(String tokenHash, String userId, Instant createdAt, Instant expiresAt) {
        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
            );
            ps.setString(1, tokenHash);
            ps.setString(2, userId);
            JdbcTimeUtils.setInstant(ps, 3, createdAt);
            JdbcTimeUtils.setInstant(ps, 4, expiresAt);
            return ps;
        });
    }

    public Optional<AuthenticatedUser> findActiveUserByTokenHash(String tokenHash, Instant now) {
        List<AuthenticatedUser> rows = jdbcTemplate.query(
                con -> {
                    var ps = con.prepareStatement(
                            "SELECT u.id, u.username, s.token_hash " +
                                    "FROM sessions s JOIN users u ON u.id = s.user_id " +
                                    "WHERE s.token_hash = ? AND s.expires_at > ?"
                    );
                    ps.setString(1, tokenHash);
                    JdbcTimeUtils.setInstant(ps, 2, now);
                    return ps;
                },
                (rs, rowNum) -> new AuthenticatedUser(
                        rs.getString("id"),
                        rs.getString("username"),
                        rs.getString("token_hash")
                )
        );
        return rows.stream().findFirst();
    }

    public void deleteByTokenHash(String tokenHash) {
        jdbcTemplate.update("DELETE FROM sessions WHERE token_hash = ?", tokenHash);
    }

    public int deleteExpired(Instant now) {
        return jdbcTemplate.update(con -> {
            var ps = con.prepareStatement("DELETE FROM sessions WHERE expires_at <= ?");
            JdbcTimeUtils.setInstant(ps, 1, now);
            return ps;
        });
    }
}
