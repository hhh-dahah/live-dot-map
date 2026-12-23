package com.livedotmap.server.controller;

import com.livedotmap.server.web.ApiErrorWriter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping(path = "/api/health", produces = "application/json; charset=utf-8")
public class HealthController {
    private static final Logger log = LoggerFactory.getLogger(HealthController.class);

    private final JdbcTemplate jdbcTemplate;
    private final ApiErrorWriter errorWriter;

    public HealthController(JdbcTemplate jdbcTemplate, ApiErrorWriter errorWriter) {
        this.jdbcTemplate = jdbcTemplate;
        this.errorWriter = errorWriter;
    }

    @GetMapping
    public ResponseEntity<Map<String, Object>> health() {
        try {
            Integer result = jdbcTemplate.queryForObject("SELECT 1", Integer.class);
            if (result != null && result == 1) {
                return ResponseEntity.ok(Map.of("status", "ok"));
            }
        } catch (Exception ex) {
            log.warn("Health check DB query failed: {}", ex.getClass().getSimpleName());
        }
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(errorWriter.buildBody("INTERNAL_ERROR", "数据库暂不可用", null));
    }
}
