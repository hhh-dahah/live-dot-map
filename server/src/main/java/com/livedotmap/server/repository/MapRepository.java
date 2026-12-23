package com.livedotmap.server.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
public class MapRepository {
    private final JdbcTemplate jdbcTemplate;

    public MapRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public int countByUserId(String userId) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM maps WHERE user_id = ?",
                Integer.class,
                userId
        );
        return count == null ? 0 : count;
    }

    public void insert(String id, String userId, String title, String documentJson, int sizeBytes, Instant now) {
        jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "INSERT INTO maps (id, user_id, title, document, size_bytes, version, created_at, updated_at) " +
                            "VALUES (?, ?, ?, ?, ?, 1, ?, ?)"
            );
            ps.setString(1, id);
            ps.setString(2, userId);
            ps.setString(3, title);
            ps.setString(4, documentJson);
            ps.setInt(5, sizeBytes);
            JdbcTimeUtils.setInstant(ps, 6, now);
            JdbcTimeUtils.setInstant(ps, 7, now);
            return ps;
        });
    }

    public List<MapSummaryRow> listByUserId(String userId) {
        return jdbcTemplate.query(
                "SELECT id, title, version, size_bytes, created_at, updated_at " +
                        "FROM maps WHERE user_id = ? ORDER BY updated_at DESC, id DESC",
                (rs, rowNum) -> new MapSummaryRow(
                        rs.getString("id"),
                        rs.getString("title"),
                        rs.getInt("version"),
                        rs.getInt("size_bytes"),
                        JdbcTimeUtils.getInstant(rs, "created_at"),
                        JdbcTimeUtils.getInstant(rs, "updated_at")
                ),
                userId
        );
    }

    public Optional<MapDetailRow> findByIdAndUserId(String id, String userId) {
        List<MapDetailRow> rows = jdbcTemplate.query(
                "SELECT id, title, version, document, created_at, updated_at " +
                        "FROM maps WHERE id = ? AND user_id = ?",
                (rs, rowNum) -> new MapDetailRow(
                        rs.getString("id"),
                        rs.getString("title"),
                        rs.getInt("version"),
                        rs.getString("document"),
                        JdbcTimeUtils.getInstant(rs, "created_at"),
                        JdbcTimeUtils.getInstant(rs, "updated_at")
                ),
                id,
                userId
        );
        return rows.stream().findFirst();
    }

    public Optional<Integer> findVersionByIdAndUserId(String id, String userId) {
        List<Integer> rows = jdbcTemplate.query(
                "SELECT version FROM maps WHERE id = ? AND user_id = ?",
                (rs, rowNum) -> rs.getInt("version"),
                id,
                userId
        );
        return rows.stream().findFirst();
    }

    public int updateDocumentIfVersionMatches(String id, String userId, int baseVersion,
                                              String documentJson, int sizeBytes, Instant updatedAt) {
        return jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "UPDATE maps SET document = ?, size_bytes = ?, version = version + 1, updated_at = ? " +
                            "WHERE id = ? AND user_id = ? AND version = ?"
            );
            ps.setString(1, documentJson);
            ps.setInt(2, sizeBytes);
            JdbcTimeUtils.setInstant(ps, 3, updatedAt);
            ps.setString(4, id);
            ps.setString(5, userId);
            ps.setInt(6, baseVersion);
            return ps;
        });
    }

    public int updateTitle(String id, String userId, String title, Instant updatedAt) {
        return jdbcTemplate.update(con -> {
            var ps = con.prepareStatement(
                    "UPDATE maps SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?"
            );
            ps.setString(1, title);
            JdbcTimeUtils.setInstant(ps, 2, updatedAt);
            ps.setString(3, id);
            ps.setString(4, userId);
            return ps;
        });
    }

    public Optional<MapMetaRow> findMetaByIdAndUserId(String id, String userId) {
        List<MapMetaRow> rows = jdbcTemplate.query(
                "SELECT id, title, version, updated_at FROM maps WHERE id = ? AND user_id = ?",
                (rs, rowNum) -> new MapMetaRow(
                        rs.getString("id"),
                        rs.getString("title"),
                        rs.getInt("version"),
                        JdbcTimeUtils.getInstant(rs, "updated_at")
                ),
                id,
                userId
        );
        return rows.stream().findFirst();
    }

    public int deleteByIdAndUserId(String id, String userId) {
        return jdbcTemplate.update("DELETE FROM maps WHERE id = ? AND user_id = ?", id, userId);
    }

    public record MapSummaryRow(String id, String title, int version, int sizeBytes,
                                Instant createdAt, Instant updatedAt) {
    }

    public record MapDetailRow(String id, String title, int version, String documentJson,
                               Instant createdAt, Instant updatedAt) {
    }

    public record MapMetaRow(String id, String title, int version, Instant updatedAt) {
    }
}
