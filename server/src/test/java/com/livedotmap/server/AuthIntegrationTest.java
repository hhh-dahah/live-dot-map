package com.livedotmap.server;

import com.fasterxml.jackson.databind.JsonNode;
import com.livedotmap.server.security.TokenService;
import org.junit.jupiter.api.Test;

import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

class AuthIntegrationTest extends IntegrationTestBase {

    @Test
    void registerLoginMeLogoutAndSessionHashing() throws Exception {
        HttpResponse<String> regResp = registerUser("测试User_1", "StrongPass123", "10.0.0.1");
        assertThat(regResp.statusCode()).isEqualTo(201);
        assertThat(regResp.headers().firstValue("Cache-Control")).hasValue("no-store");
        assertThat(regResp.headers().firstValue("Content-Type").orElse("")).contains("application/json");
        assertThat(regResp.headers().firstValue("Content-Type").orElse("").toLowerCase()).contains("utf-8");

        assertThat(regResp.headers().allValues("Set-Cookie")).hasSize(1);
        String setCookie = regResp.headers().firstValue("Set-Cookie").orElse("");
        assertThat(setCookie).contains("ldm_session=").contains("HttpOnly").contains("SameSite=Lax").contains("Path=/");

        String cookie = extractSessionCookie(regResp);
        String rawToken = extractSessionTokenValue(cookie);
        String expectedHash = TokenService.sha256Hex(rawToken);

        // Database stores only SHA-256 hash, never raw token
        Integer hashCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM sessions WHERE token_hash = ?", Integer.class, expectedHash);
        Integer rawCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM sessions WHERE token_hash = ?", Integer.class, rawToken);
        assertThat(hashCount).isEqualTo(1);
        assertThat(rawCount).isEqualTo(0);

        JsonNode regBody = parseJson(regResp);
        String userId = regBody.get("id").asText();
        assertThat(regBody.get("username").asText()).isEqualTo("测试User_1");

        // GET /api/auth/me works with cookie
        HttpResponse<String> meResp = send("GET", "/api/auth/me", null, Map.of("Cookie", cookie));
        assertThat(meResp.statusCode()).isEqualTo(200);
        assertThat(parseJson(meResp).get("id").asText()).isEqualTo(userId);

        // Login with same account (case-insensitive match)
        HttpResponse<String> loginResp = loginUser("测试user_1", "StrongPass123", "10.0.0.1");
        assertThat(loginResp.statusCode()).isEqualTo(200);
        assertThat(loginResp.headers().allValues("Set-Cookie")).hasSize(1);
        String loginCookie = extractSessionCookie(loginResp);
        assertThat(loginCookie).isNotNull().isNotEqualTo(cookie);

        // Logout invalidates the session cookie
        HttpResponse<String> logoutResp = send("POST", "/api/auth/logout", null, Map.of("Cookie", cookie));
        assertThat(logoutResp.statusCode()).isEqualTo(204);
        assertThat(logoutResp.headers().allValues("Set-Cookie")).hasSize(1);
        assertThat(logoutResp.headers().firstValue("Set-Cookie").orElse("")).contains("Max-Age=0");

        HttpResponse<String> meAfterLogout = send("GET", "/api/auth/me", null, Map.of("Cookie", cookie));
        assertThat(meAfterLogout.statusCode()).isEqualTo(401);
        assertThat(parseJson(meAfterLogout).at("/error/code").asText()).isEqualTo("UNAUTHENTICATED");

        // Logout when not logged in still returns 204
        HttpResponse<String> anonLogout = send("POST", "/api/auth/logout", null, Map.of());
        assertThat(anonLogout.statusCode()).isEqualTo(204);
        assertThat(anonLogout.headers().allValues("Set-Cookie").size()).isLessThanOrEqualTo(1);
    }

    @Test
    void expiredSessionIsRejected() throws Exception {
        HttpResponse<String> regResp = registerUser("ExpireUser", "StrongPass123", "10.0.0.2");
        assertThat(regResp.statusCode()).isEqualTo(201);
        String cookie = extractSessionCookie(regResp);
        String tokenHash = TokenService.sha256Hex(extractSessionTokenValue(cookie));

        assertThat(send("GET", "/api/auth/me", null, Map.of("Cookie", cookie)).statusCode()).isEqualTo(200);
        Instant past = Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MILLIS);
        int changed = jdbcTemplate.update(connection -> {
            var ps = connection.prepareStatement("UPDATE sessions SET expires_at = ? WHERE token_hash = ?");
            ps.setTimestamp(1, Timestamp.from(past), Calendar.getInstance(TimeZone.getTimeZone("UTC")));
            ps.setString(2, tokenHash);
            return ps;
        });
        assertThat(changed).isEqualTo(1);
        Instant written = jdbcTemplate.queryForObject("SELECT expires_at FROM sessions WHERE token_hash = ?",
                (rs, n) -> rs.getObject(1, LocalDateTime.class).toInstant(ZoneOffset.UTC), tokenHash);
        assertThat(written).isEqualTo(past);

        HttpResponse<String> meResp = send("GET", "/api/auth/me", null, Map.of("Cookie", cookie));
        assertThat(meResp.statusCode()).isEqualTo(401);
        assertThat(parseJson(meResp).at("/error/code").asText()).isEqualTo("UNAUTHENTICATED");
    }

    @Test
    void duplicateUsernameCaseInsensitiveAndConcurrent() throws Exception {
        HttpResponse<String> first = registerUser("Alice_01", "StrongPass123", "10.0.0.3");
        assertThat(first.statusCode()).isEqualTo(201);

        HttpResponse<String> dup = registerUser("alice_01", "AnotherPass123", "10.0.0.3");
        assertThat(dup.statusCode()).isEqualTo(409);
        assertThat(parseJson(dup).at("/error/code").asText()).isEqualTo("USERNAME_TAKEN");

        // Concurrent registration race with same case-insensitive username
        int threads = 6;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch start = new CountDownLatch(1);
        List<Callable<Integer>> tasks = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            String variant = (i % 2 == 0) ? "RaceUser" : "raceuser";
            String ip = "10.1.0." + i;
            tasks.add(() -> {
                ready.countDown();
                start.await();
                return registerUser(variant, "StrongPass123", ip).statusCode();
            });
        }
        try {
            List<Future<Integer>> futures = new ArrayList<>();
            for (Callable<Integer> task : tasks) {
                futures.add(pool.submit(task));
            }
            ready.await();
            start.countDown();
            List<Integer> codes = new ArrayList<>();
            for (Future<Integer> f : futures) {
                codes.add(f.get());
            }
            assertThat(codes.stream().filter(c -> c == 201).count()).isEqualTo(1);
            assertThat(codes.stream().filter(c -> c == 409).count()).isEqualTo(threads - 1);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void weakPasswordAndInvalidUsernameRejected() throws Exception {
        assertThat(registerUser("ab", "StrongPass123", "10.0.0.4").statusCode()).isEqualTo(400);
        assertThat(registerUser("a".repeat(21), "StrongPass123", "10.0.0.4").statusCode()).isEqualTo(400);
        assertThat(registerUser("bad-name!", "StrongPass123", "10.0.0.4").statusCode()).isEqualTo(400);
        assertThat(registerUser("good_name", "short7", "10.0.0.4").statusCode()).isEqualTo(400);
        // 25 Chinese chars = 75 UTF-8 bytes > 72
        assertThat(registerUser("good_name", "密".repeat(25), "10.0.0.4").statusCode()).isEqualTo(400);
        // 8 Chinese chars = 24 UTF-8 bytes <= 72 -> valid
        assertThat(registerUser("中文用户", "密码测试一二三四", "10.0.0.4").statusCode()).isEqualTo(201);
    }

    @Test
    void loginErrorIdenticalAndUnsupportedMediaTypeAndInvalidJson() throws Exception {
        registerUser("RealUser", "StrongPass123", "10.0.0.5");

        HttpResponse<String> wrongPass = loginUser("RealUser", "WrongPass999", "10.0.0.5");
        HttpResponse<String> noUser = loginUser("GhostUser", "WrongPass999", "10.0.0.5");
        assertThat(wrongPass.statusCode()).isEqualTo(401);
        assertThat(noUser.statusCode()).isEqualTo(401);
        assertThat(wrongPass.body()).isEqualTo(noUser.body());
        assertThat(parseJson(wrongPass).at("/error/code").asText()).isEqualTo("BAD_CREDENTIALS");

        HttpResponse<String> badType = send("POST", "/api/auth/login",
                "{\"username\":\"a\",\"password\":\"b\"}", Map.of("Content-Type", "text/plain"));
        assertThat(badType.statusCode()).isEqualTo(415);
        assertThat(parseJson(badType).at("/error/code").asText()).isEqualTo("UNSUPPORTED_MEDIA_TYPE");

        HttpResponse<String> badJson = send("POST", "/api/auth/login", "{not-json", Map.of());
        assertThat(badJson.statusCode()).isEqualTo(400);
        assertThat(parseJson(badJson).at("/error/code").asText()).isEqualTo("INVALID_INPUT");
    }

    @Test
    void surroundingUsernameSpacesAreRejectedAndCountTowardLoginLimit() throws Exception {
        String username = "SpaceUser";
        String password = "StrongPass123";
        String ip = "10.0.0.6";
        assertThat(registerUser(username, password, ip).statusCode()).isEqualTo(201);

        HttpResponse<String> wrong = loginUser(username, "WrongPass999", ip);
        assertThat(wrong.statusCode()).isEqualTo(401);
        assertThat(parseJson(wrong).at("/error/code").asText()).isEqualTo("BAD_CREDENTIALS");

        HttpResponse<String> unknown = loginUser("MissingUser ", password, ip);
        assertThat(unknown.statusCode()).isEqualTo(401);
        assertThat(unknown.body()).isEqualTo(wrong.body());

        for (int i = 0; i < 9; i++) {
            String padded = i % 2 == 0 ? "sPaCeUsEr " : " SpaceUser";
            HttpResponse<String> response = loginUser(padded, password, ip);
            assertThat(response.statusCode()).isEqualTo(401);
            assertThat(response.body()).isEqualTo(wrong.body());
            assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        }

        HttpResponse<String> blocked = loginUser(username, password, ip);
        assertThat(blocked.statusCode()).isEqualTo(429);
        assertThat(parseJson(blocked).at("/error/code").asText()).isEqualTo("TOO_MANY_ATTEMPTS");
        assertThat(loginUser(username, password, "10.0.0.7").statusCode()).isEqualTo(200);
    }

    @Test
    void loginAndRegisterRateLimitsReturn429() throws Exception {
        registerUser("LimitUser", "StrongPass123", "10.0.0.9");

        // 10 failed login attempts for same username + IP -> 11th returns 429
        for (int i = 0; i < 10; i++) {
            HttpResponse<String> resp = loginUser("LimitUser", "WrongPass123", "10.0.0.9");
            assertThat(resp.statusCode()).isEqualTo(401);
        }
        HttpResponse<String> blocked = loginUser("LimitUser", "StrongPass123", "10.0.0.9");
        assertThat(blocked.statusCode()).isEqualTo(429);
        assertThat(parseJson(blocked).at("/error/code").asText()).isEqualTo("TOO_MANY_ATTEMPTS");

        // Register rate limit: 30 per hour per IP -> 31st returns 429
        String ip = "10.2.2.2";
        for (int i = 0; i < 30; i++) {
            HttpResponse<String> r = registerUser("Bulk_" + i, "StrongPass123", ip);
            assertThat(r.statusCode()).isEqualTo(201);
        }
        HttpResponse<String> regBlocked = registerUser("Bulk_30", "StrongPass123", ip);
        assertThat(regBlocked.statusCode()).isEqualTo(429);
        assertThat(parseJson(regBlocked).at("/error/code").asText()).isEqualTo("TOO_MANY_ATTEMPTS");
    }
}
