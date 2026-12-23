package com.livedotmap.server;

import org.junit.jupiter.api.Test;

import java.net.http.HttpResponse;

import static org.assertj.core.api.Assertions.assertThat;

class UsernameCollationIntegrationTest extends IntegrationTestBase {

    @Test
    void rareAndCompatibilityHanCharactersAreDistinct() throws Exception {
        // CJK Unified Ideographs Extension B: U+20000 (𠀀) and U+20001 (𠀁)
        String extB1 = new String(Character.toChars(0x20000)) + "用户A";
        String extB2 = new String(Character.toChars(0x20001)) + "用户A";

        HttpResponse<String> r1 = registerUser(extB1, "StrongPass123", "10.8.0.1");
        assertThat(r1.statusCode()).isEqualTo(201);
        assertThat(parseJson(r1).get("username").asText()).isEqualTo(extB1);

        HttpResponse<String> r2 = registerUser(extB2, "StrongPass123", "10.8.0.1");
        assertThat(r2.statusCode())
                .as("U+20000 and U+20001 must not collide")
                .isEqualTo(201);
        assertThat(parseJson(r2).get("username").asText()).isEqualTo(extB2);

        // Exact duplicate of rare Han username still returns 409
        HttpResponse<String> dupExtB = registerUser(extB1, "StrongPass123", "10.8.0.1");
        assertThat(dupExtB.statusCode()).isEqualTo(409);
        assertThat(parseJson(dupExtB).at("/error/code").asText()).isEqualTo("USERNAME_TAKEN");

        // CJK Compatibility Ideograph: U+798F (福) and U+FA1B (福)
        String normalFu = "\u798F测试A";
        String compatFu = "\uFA1B测试A";
        assertThat(registerUser(normalFu, "StrongPass123", "10.8.0.1").statusCode()).isEqualTo(201);
        assertThat(registerUser(compatFu, "StrongPass123", "10.8.0.1").statusCode())
                .as("U+798F and U+FA1B must not collide")
                .isEqualTo(201);

        // Each account logs in as itself, not the other
        assertThat(loginUser(extB1, "StrongPass123", "10.8.0.2").statusCode()).isEqualTo(200);
        assertThat(loginUser(extB2, "StrongPass123", "10.8.0.2").statusCode()).isEqualTo(200);
        assertThat(parseJson(loginUser(extB1, "StrongPass123", "10.8.0.2")).get("username").asText()).isEqualTo(extB1);
        assertThat(parseJson(loginUser(extB2, "StrongPass123", "10.8.0.2")).get("username").asText()).isEqualTo(extB2);

        // ASCII case-insensitive uniqueness still applies
        assertThat(registerUser("CaseCheck", "StrongPass123", "10.8.0.3").statusCode()).isEqualTo(201);
        HttpResponse<String> dupAscii = registerUser("casecheck", "StrongPass123", "10.8.0.3");
        assertThat(dupAscii.statusCode()).isEqualTo(409);
        assertThat(parseJson(dupAscii).at("/error/code").asText()).isEqualTo("USERNAME_TAKEN");
    }

    @Test
    void usernameLowerColumnUsesBinaryCollation() {
        String collation = jdbcTemplate.queryForObject(
                "SELECT COLLATION_NAME FROM information_schema.COLUMNS " +
                        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'username_lower'",
                String.class
        );
        assertThat(collation).isEqualTo("utf8mb4_bin");
    }
}
