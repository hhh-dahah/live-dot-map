package com.livedotmap.server;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
public abstract class IntegrationTestBase {
    public static final String TEST_PROXY_SECRET = "test-proxy-secret-value-at-least-32-bytes-long-012345";

    private static final Map<String, String> DOTENV = loadDotEnv();
    private static final Duration HTTP_TIMEOUT = Duration.ofSeconds(
            Long.getLong("ldm.test.http-timeout-seconds", 15L));

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String testUrl = resolveConfig("LDM_TEST_DATASOURCE_URL", null);
        if (testUrl == null || testUrl.isBlank()) {
            throw new IllegalStateException("LDM_TEST_DATASOURCE_URL must be set in env or server/.env.local");
        }
        String username = resolveConfig("SPRING_DATASOURCE_USERNAME", null);
        String password = resolveConfig("SPRING_DATASOURCE_PASSWORD", null);

        registry.add("spring.datasource.url", () -> testUrl);
        registry.add("spring.datasource.username", () -> username);
        registry.add("spring.datasource.password", () -> password);
        registry.add("ldm.proxy-secret", () -> TEST_PROXY_SECRET);
        registry.add("ldm.cookie-secure", () -> "false");
    }

    @LocalServerPort
    protected int port;

    @Autowired
    protected JdbcTemplate jdbcTemplate;

    @Autowired
    protected ObjectMapper objectMapper;

    protected final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @BeforeEach
    void cleanDatabase() {
        jdbcTemplate.update("DELETE FROM maps");
        jdbcTemplate.update("DELETE FROM sessions");
        jdbcTemplate.update("DELETE FROM rate_limits");
        jdbcTemplate.update("DELETE FROM users");
    }

    protected String url(String path) {
        return "http://127.0.0.1:" + port + path;
    }

    protected HttpResponse<String> send(String method, String path, String body, Map<String, String> extraHeaders)
            throws IOException, InterruptedException {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(url(path)))
                .timeout(HTTP_TIMEOUT)
                .header("X-LDM-Proxy-Secret", TEST_PROXY_SECRET);

        if (!"GET".equalsIgnoreCase(method)) {
            builder.header("X-LDM-Request", "1");
        }
        if (body != null && !body.isEmpty() && (extraHeaders == null || !hasHeaderIgnoreCase(extraHeaders, "Content-Type"))) {
            builder.header("Content-Type", "application/json; charset=utf-8");
        }
        if (extraHeaders != null) {
            extraHeaders.forEach(builder::header);
        }

        HttpRequest.BodyPublisher publisher = (body == null)
                ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8);
        builder.method(method.toUpperCase(), publisher);

        return httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    protected HttpResponse<String> registerUser(String username, String password, String clientIp)
            throws IOException, InterruptedException {
        Map<String, String> headers = new HashMap<>();
        if (clientIp != null) {
            headers.put("X-LDM-Client-IP", clientIp);
        }
        String payload = objectMapper.writeValueAsString(Map.of("username", username, "password", password));
        return send("POST", "/api/auth/register", payload, headers);
    }

    protected HttpResponse<String> loginUser(String username, String password, String clientIp)
            throws IOException, InterruptedException {
        Map<String, String> headers = new HashMap<>();
        if (clientIp != null) {
            headers.put("X-LDM-Client-IP", clientIp);
        }
        String payload = objectMapper.writeValueAsString(Map.of("username", username, "password", password));
        return send("POST", "/api/auth/login", payload, headers);
    }

    protected String extractSessionCookie(HttpResponse<?> response) {
        Optional<String> setCookie = response.headers().allValues("Set-Cookie").stream()
                .filter(v -> v.startsWith("ldm_session="))
                .findFirst();
        if (setCookie.isEmpty()) {
            return null;
        }
        String pair = setCookie.get().split(";", 2)[0];
        return pair;
    }

    protected String extractSessionTokenValue(String cookiePair) {
        return cookiePair.substring("ldm_session=".length());
    }

    protected JsonNode parseJson(HttpResponse<String> response) throws IOException {
        return objectMapper.readTree(response.body());
    }

    protected static String resolveConfig(String key, String fallback) {
        String fromEnv = System.getenv(key);
        if (fromEnv != null && !fromEnv.isBlank()) {
            return fromEnv;
        }
        String fromDotEnv = DOTENV.get(key);
        if (fromDotEnv != null && !fromDotEnv.isBlank()) {
            return fromDotEnv;
        }
        return fallback;
    }

    private static boolean hasHeaderIgnoreCase(Map<String, String> headers, String target) {
        return headers.keySet().stream().anyMatch(k -> k.equalsIgnoreCase(target));
    }

    private static Map<String, String> loadDotEnv() {
        Map<String, String> values = new HashMap<>();
        List<Path> candidates = List.of(Path.of(".env.local"), Path.of("server", ".env.local"));
        for (Path path : candidates) {
            if (Files.isRegularFile(path)) {
                try {
                    for (String rawLine : Files.readAllLines(path, StandardCharsets.UTF_8)) {
                        String line = rawLine.trim();
                        if (line.isEmpty() || line.startsWith("#")) {
                            continue;
                        }
                        int eq = line.indexOf('=');
                        if (eq > 0) {
                            values.put(line.substring(0, eq).trim(), line.substring(eq + 1).trim());
                        }
                    }
                    break;
                } catch (IOException ignored) {
                    // Fall back to environment variables only
                }
            }
        }
        return values;
    }
}
