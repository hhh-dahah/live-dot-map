package com.livedotmap.server.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
public class UserRepository {
    private final JdbcTemplate jdbcTemplate;

    public UserRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public void insert(String id, String username, String usernameLower, String passwordHash, Instant createdAt) {
        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "INSERT INTO users (id, username, username_lower, password_hash, created_at) VALUES (?, ?, ?, ?, ?)"
            );
            ps.setString(1, id);
            ps.setString(2, username);
            ps.setString(3, usernameLower);
            ps.setString(4, passwordHash);
            JdbcTimeUtils.setInstant(ps, 5, createdAt);
            return ps;
        });
    }

    public Optional<UserRecord> findByUsernameLower(String usernameLower) {
        List<UserRecord> rows = jdbcTemplate.query(
                "SELECT id, username, password_hash FROM users WHERE username_lower = ?",
                (rs, rowNum) -> new UserRecord(
                        rs.getString("id"),
                        rs.getString("username"),
                        rs.getString("password_hash")
                ),
                usernameLower
        );
        return rows.stream().findFirst();
    }

    /**
     * Acquires a row lock on the user record so concurrent map creation counts stay exact
     * across threads and multiple server instances (MySQL 8 InnoDB and TiDB).
     */
    public boolean lockById(String userId) {
        List<String> rows = jdbcTemplate.query(
                "SELECT id FROM users WHERE id = ? FOR UPDATE",
                (rs, rowNum) -> rs.getString("id"),
                userId
        );
        return !rows.isEmpty();
    }

    public record UserRecord(String id, String username, String passwordHash) {
    }
}
