package com.livedotmap.server;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.RepetitionInfo;
import org.junit.jupiter.api.Test;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

class MapIntegrationTest extends IntegrationTestBase {

    @Test
    void createChecksExpectedAccountBeforeWriting() throws Exception {
        var alice = registerUser("ExpectedAlice", "StrongPass123", "10.0.1.7");
        var bob = registerUser("ExpectedBob", "StrongPass123", "10.0.1.8");
        Map<String, String> aliceAuth = Map.of("Cookie", extractSessionCookie(alice));
        Map<String, String> bobAuth = Map.of("Cookie", extractSessionCookie(bob));
        String body = objectMapper.writeValueAsString(Map.of(
                "title", "账号核对", "document", Map.of("nodes", List.of()),
                "expectedUserId", parseJson(alice).get("id").asText()));

        var rejected = send("POST", "/api/maps", body, bobAuth);
        assertThat(rejected.statusCode()).isEqualTo(409);
        assertThat(parseJson(rejected).at("/error/code").asText()).isEqualTo("ACCOUNT_CHANGED");
        assertThat(parseJson(send("GET", "/api/maps", null, bobAuth)).get("maps").size()).isZero();
        assertThat(parseJson(send("GET", "/api/maps", null, aliceAuth)).get("maps").size()).isZero();
        assertThat(send("POST", "/api/maps", body, aliceAuth).statusCode()).isEqualTo(201);
    }

    @Test
    void crudRenameVersionConflictAndUtf8EmojiNestedJson() throws Exception {
        String cookie = extractSessionCookie(registerUser("MapperA", "StrongPass123", "10.0.1.1"));
        Map<String, String> auth = Map.of("Cookie", cookie);

        Map<String, Object> doc = new LinkedHashMap<>();
        doc.put("title", "活点地图 🚀");
        doc.put("nodes", List.of(
                Map.of("id", "n1", "text", "你好世界 🌍", "meta", Map.of("pinned", true, "tags", List.of("重要", "✨"))),
                Map.of("id", "n2", "text", "嵌套", "nested", Map.of("level", 2, "scores", List.of(1, 2.5, 3)))
        ));
        doc.put("edges", List.of(Map.of("from", "n1", "to", "n2")));

        String createBody = objectMapper.writeValueAsString(Map.of("title", "  我的地图  ", "document", doc));
        HttpResponse<String> createResp = send("POST", "/api/maps", createBody, auth);
        assertThat(createResp.statusCode()).isEqualTo(201);
        JsonNode created = parseJson(createResp);
        String mapId = created.get("id").asText();
        assertThat(created.get("title").asText()).isEqualTo("我的地图");
        assertThat(created.get("version").asInt()).isEqualTo(1);
        assertThat(created.get("createdAt").asText()).endsWith("Z");
        assertThat(created.get("updatedAt").asText()).endsWith("Z");

        // GET detail matches nested Chinese/emoji document identically
        HttpResponse<String> getResp = send("GET", "/api/maps/" + mapId, null, auth);
        assertThat(getResp.statusCode()).isEqualTo(200);
        JsonNode detail = parseJson(getResp);
        assertThat(detail.get("document")).isEqualTo(objectMapper.valueToTree(doc));

        // GET list does not include document
        HttpResponse<String> listResp = send("GET", "/api/maps", null, auth);
        assertThat(listResp.statusCode()).isEqualTo(200);
        JsonNode listItem = parseJson(listResp).at("/maps/0");
        assertThat(listItem.get("id").asText()).isEqualTo(mapId);
        assertThat(listItem.has("document")).isFalse();
        assertThat(listItem.get("sizeBytes").asInt()).isGreaterThan(0);

        // PATCH rename does NOT change version
        HttpResponse<String> renameResp = send("PATCH", "/api/maps/" + mapId,
                objectMapper.writeValueAsString(Map.of("title", "改名后地图")), auth);
        assertThat(renameResp.statusCode()).isEqualTo(200);
        JsonNode renamed = parseJson(renameResp);
        assertThat(renamed.get("title").asText()).isEqualTo("改名后地图");
        assertThat(renamed.get("version").asInt()).isEqualTo(1);

        // PUT save advances version to 2
        Map<String, Object> docV2 = Map.of("nodes", List.of(Map.of("id", "v2", "text", "新版本 🎯")));
        HttpResponse<String> saveResp = send("PUT", "/api/maps/" + mapId,
                objectMapper.writeValueAsString(Map.of("baseVersion", 1, "document", docV2)), auth);
        assertThat(saveResp.statusCode()).isEqualTo(200);
        assertThat(parseJson(saveResp).get("version").asInt()).isEqualTo(2);

        // PUT with stale baseVersion=1 returns 409 VERSION_CONFLICT with currentVersion=2
        HttpResponse<String> conflictResp = send("PUT", "/api/maps/" + mapId,
                objectMapper.writeValueAsString(Map.of("baseVersion", 1, "document", Map.of("stale", true))), auth);
        assertThat(conflictResp.statusCode()).isEqualTo(409);
        JsonNode conflict = parseJson(conflictResp);
        assertThat(conflict.at("/error/code").asText()).isEqualTo("VERSION_CONFLICT");
        assertThat(conflict.get("currentVersion").asInt()).isEqualTo(2);

        // DELETE removes map
        HttpResponse<String> delResp = send("DELETE", "/api/maps/" + mapId, null, auth);
        assertThat(delResp.statusCode()).isEqualTo(204);
        assertThat(send("GET", "/api/maps/" + mapId, null, auth).statusCode()).isEqualTo(404);
    }

    @Test
    void concurrentSaveAllowsOnlyOneWinner() throws Exception {
        String cookie = extractSessionCookie(registerUser("ConcSaver", "StrongPass123", "10.0.1.2"));
        Map<String, String> auth = Map.of("Cookie", cookie);

        HttpResponse<String> created = send("POST", "/api/maps",
                objectMapper.writeValueAsString(Map.of("title", "并发测试", "document", Map.of("v", 1))), auth);
        String mapId = parseJson(created).get("id").asText();

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Callable<HttpResponse<String>> saveA = () -> {
                ready.countDown();
                start.await();
                return send("PUT", "/api/maps/" + mapId,
                        objectMapper.writeValueAsString(Map.of("baseVersion", 1, "document", Map.of("by", "A"))), auth);
            };
            Callable<HttpResponse<String>> saveB = () -> {
                ready.countDown();
                start.await();
                return send("PUT", "/api/maps/" + mapId,
                        objectMapper.writeValueAsString(Map.of("baseVersion", 1, "document", Map.of("by", "B"))), auth);
            };
            Future<HttpResponse<String>> fa = pool.submit(saveA);
            Future<HttpResponse<String>> fb = pool.submit(saveB);
            ready.await();
            start.countDown();

            HttpResponse<String> ra = fa.get();
            HttpResponse<String> rb = fb.get();
            List<Integer> statuses = List.of(ra.statusCode(), rb.statusCode());
            assertThat(statuses).containsExactlyInAnyOrder(200, 409);

            HttpResponse<String> loser = ra.statusCode() == 409 ? ra : rb;
            assertThat(parseJson(loser).get("currentVersion").asInt()).isEqualTo(2);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void crossUserAccessReturns404AndDoesNotMutateTarget() throws Exception {
        String cookieA = extractSessionCookie(registerUser("OwnerA", "StrongPass123", "10.0.1.3"));
        String cookieB = extractSessionCookie(registerUser("OwnerB", "StrongPass123", "10.0.1.4"));
        Map<String, String> authA = Map.of("Cookie", cookieA);
        Map<String, String> authB = Map.of("Cookie", cookieB);

        HttpResponse<String> createdB = send("POST", "/api/maps",
                objectMapper.writeValueAsString(Map.of("title", "B的私密地图", "document", Map.of("secret", "keep"))), authB);
        String mapB = parseJson(createdB).get("id").asText();

        assertThat(send("GET", "/api/maps/" + mapB, null, authA).statusCode()).isEqualTo(404);
        assertThat(send("PUT", "/api/maps/" + mapB,
                objectMapper.writeValueAsString(Map.of("baseVersion", 1, "document", Map.of("hacked", true))), authA)
                .statusCode()).isEqualTo(404);
        assertThat(send("PATCH", "/api/maps/" + mapB,
                objectMapper.writeValueAsString(Map.of("title", "偷改标题")), authA)
                .statusCode()).isEqualTo(404);
        assertThat(send("DELETE", "/api/maps/" + mapB, null, authA).statusCode()).isEqualTo(404);

        // Verify B's map is completely untouched
        HttpResponse<String> checkB = send("GET", "/api/maps/" + mapB, null, authB);
        assertThat(checkB.statusCode()).isEqualTo(200);
        JsonNode nodeB = parseJson(checkB);
        assertThat(nodeB.get("title").asText()).isEqualTo("B的私密地图");
        assertThat(nodeB.get("version").asInt()).isEqualTo(1);
        assertThat(nodeB.at("/document/secret").asText()).isEqualTo("keep");
    }

    @RepeatedTest(value = 5, failureThreshold = 1)
    void mapLimit50EnforcedUnderConcurrency(RepetitionInfo repetition) throws Exception {
        HttpResponse<String> registration = registerUser("LimitMapper", "StrongPass123", "10.0.1.5");
        assertThat(registration.statusCode()).isEqualTo(201);
        String userId = parseJson(registration).get("id").asText();
        String cookie = extractSessionCookie(registration);
        Map<String, String> auth = Map.of("Cookie", cookie);

        List<Object> args = new ArrayList<>();
        for (int i = 0; i < 49; i++) {
            args.add(UUID.randomUUID().toString());
            args.add(userId);
        }
        jdbcTemplate.update(
                "INSERT INTO maps (id, user_id, title, document, size_bytes, created_at, updated_at) VALUES " +
                        String.join(", ", Collections.nCopies(49, "(?, ?, 'Seed', '{}', 2, NOW(3), NOW(3))")),
                args.toArray());
        assertThat(countMaps(userId)).isEqualTo(49);

        // Fire 3 concurrent creates at 49 -> exactly 1 succeeds (#50), 2 fail with 409 MAP_LIMIT_REACHED
        ExecutorService pool = Executors.newFixedThreadPool(3);
        CountDownLatch ready = new CountDownLatch(3);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<HttpResponse<String>>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < 3; i++) {
                final int idx = i;
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    start.await();
                    return send("POST", "/api/maps",
                            objectMapper.writeValueAsString(Map.of("title", "Race " + idx, "document", Map.of("r", idx))), auth);
                }));
            }
            ready.await();
            start.countDown();

            List<HttpResponse<String>> responses = new ArrayList<>();
            for (Future<HttpResponse<String>> f : futures) {
                responses.add(f.get());
            }
            List<Integer> statuses = responses.stream().map(HttpResponse::statusCode).toList();
            int finalCount = countMaps(userId);
            System.out.printf("Map limit round %d: HTTP %s, database count=%d%n",
                    repetition.getCurrentRepetition(), statuses, finalCount);
            assertThat(finalCount).isEqualTo(50);
            assertThat(statuses).containsExactlyInAnyOrder(201, 409, 409);
            for (HttpResponse<String> response : responses) {
                if (response.statusCode() == 409) {
                    assertThat(parseJson(response).at("/error/code").asText()).isEqualTo("MAP_LIMIT_REACHED");
                }
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void emojiDocumentUsesExactUtf8BytesAtSizeLimit() throws Exception {
        HttpResponse<String> registration = registerUser("EmojiMapper", "StrongPass123", "10.0.1.6");
        assertThat(registration.statusCode()).isEqualTo(201);
        String userId = parseJson(registration).get("id").asText();
        Map<String, String> auth = Map.of("Cookie", extractSessionCookie(registration));

        String prefix = "{\"data\":\"大地图🚀";
        String suffix = "\"}";
        int limit = 2_097_152;
        int padding = limit - (prefix + suffix).getBytes(StandardCharsets.UTF_8).length;
        String exact = prefix + "a".repeat(padding) + suffix;
        String oversized = prefix + "a".repeat(padding + 1) + suffix;
        byte[] expected = exact.getBytes(StandardCharsets.UTF_8);
        assertThat(expected.length).isEqualTo(limit);
        assertThat(oversized.getBytes(StandardCharsets.UTF_8).length).isEqualTo(limit + 1);

        HttpResponse<String> created = send("POST", "/api/maps",
                "{\"title\":\"exact\",\"document\":" + exact + "}", auth);
        assertThat(created.statusCode()).isEqualTo(201);
        String mapId = parseJson(created).get("id").asText();
        String expectedDigest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(expected));
        jdbcTemplate.queryForObject(
                "SELECT size_bytes, OCTET_LENGTH(document), SHA2(document, 256) FROM maps WHERE id = ?",
                (rs, rowNum) -> {
                    assertThat(rs.getInt(1)).isEqualTo(limit);
                    assertThat(rs.getInt(2)).isEqualTo(limit);
                    assertThat(rs.getString(3)).isEqualTo(expectedDigest);
                    return Boolean.TRUE;
                }, mapId);

        HttpResponse<String> rejected = send("POST", "/api/maps",
                "{\"title\":\"oversized\",\"document\":" + oversized + "}", auth);
        assertThat(rejected.statusCode()).isEqualTo(413);
        assertThat(parseJson(rejected).at("/error/code").asText()).isEqualTo("TOO_LARGE");
        assertThat(countMaps(userId)).isEqualTo(1);
    }

    private int countMaps(String userId) {
        return jdbcTemplate.queryForObject("SELECT COUNT(*) FROM maps WHERE user_id = ?", Integer.class, userId);
    }
}
