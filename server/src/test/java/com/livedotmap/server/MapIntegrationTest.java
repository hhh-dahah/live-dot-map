package com.livedotmap.server;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

class MapIntegrationTest extends IntegrationTestBase {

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

    @Test
    void mapLimit50EnforcedUnderConcurrency() throws Exception {
        String cookie = extractSessionCookie(registerUser("LimitMapper", "StrongPass123", "10.0.1.5"));
        Map<String, String> auth = Map.of("Cookie", cookie);

        for (int i = 0; i < 49; i++) {
            HttpResponse<String> r = send("POST", "/api/maps",
                    objectMapper.writeValueAsString(Map.of("title", "Map " + i, "document", Map.of("i", i))), auth);
            assertThat(r.statusCode()).isEqualTo(201);
        }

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

            int createdCount = 0;
            int conflictCount = 0;
            for (Future<HttpResponse<String>> f : futures) {
                HttpResponse<String> r = f.get();
                if (r.statusCode() == 201) {
                    createdCount++;
                } else if (r.statusCode() == 409) {
                    assertThat(parseJson(r).at("/error/code").asText()).isEqualTo("MAP_LIMIT_REACHED");
                    conflictCount++;
                }
            }
            assertThat(createdCount).isEqualTo(1);
            assertThat(conflictCount).isEqualTo(2);
        } finally {
            pool.shutdownNow();
        }
    }
}
