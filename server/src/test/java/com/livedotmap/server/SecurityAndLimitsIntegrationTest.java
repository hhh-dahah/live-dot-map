package com.livedotmap.server;

import org.junit.jupiter.api.Test;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class SecurityAndLimitsIntegrationTest extends IntegrationTestBase {

    @Test
    void healthEndpointAndProxySecretAndCsrfAndAuthChecks() throws Exception {
        // Health OK with valid proxy secret
        HttpResponse<String> health = send("GET", "/api/health", null, Map.of());
        assertThat(health.statusCode()).isEqualTo(200);
        assertThat(parseJson(health).get("status").asText()).isEqualTo("ok");
        assertThat(health.headers().firstValue("Cache-Control")).hasValue("no-store");

        // Missing proxy secret on /api/health -> 403 FORBIDDEN
        HttpRequest noSecret = HttpRequest.newBuilder()
                .uri(URI.create(url("/api/health")))
                .GET()
                .build();
        HttpResponse<String> noSecretResp = httpClient.send(noSecret, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertThat(noSecretResp.statusCode()).isEqualTo(403);
        assertThat(parseJson(noSecretResp).at("/error/code").asText()).isEqualTo("FORBIDDEN");

        // Wrong proxy secret -> 403 FORBIDDEN
        HttpRequest badSecret = HttpRequest.newBuilder()
                .uri(URI.create(url("/api/health")))
                .header("X-LDM-Proxy-Secret", "wrong-secret")
                .GET()
                .build();
        HttpResponse<String> badSecretResp = httpClient.send(badSecret, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertThat(badSecretResp.statusCode()).isEqualTo(403);
        assertThat(parseJson(badSecretResp).at("/error/code").asText()).isEqualTo("FORBIDDEN");

        // Missing X-LDM-Request on POST -> 403 CSRF_REJECTED
        HttpRequest noCsrf = HttpRequest.newBuilder()
                .uri(URI.create(url("/api/auth/logout")))
                .header("X-LDM-Proxy-Secret", TEST_PROXY_SECRET)
                .POST(HttpRequest.BodyPublishers.noBody())
                .build();
        HttpResponse<String> noCsrfResp = httpClient.send(noCsrf, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertThat(noCsrfResp.statusCode()).isEqualTo(403);
        assertThat(parseJson(noCsrfResp).at("/error/code").asText()).isEqualTo("CSRF_REJECTED");

        // Unauthenticated GET /api/maps -> 401 UNAUTHENTICATED
        HttpResponse<String> unauth = send("GET", "/api/maps", null, Map.of());
        assertThat(unauth.statusCode()).isEqualTo(401);
        assertThat(parseJson(unauth).at("/error/code").asText()).isEqualTo("UNAUTHENTICATED");
    }

    @Test
    void oversizedDocumentReturns413() throws Exception {
        String cookie = extractSessionCookie(registerUser("BigDocUser", "StrongPass123", "10.0.2.1"));
        Map<String, String> auth = Map.of("Cookie", cookie);

        // Request body is ~2.1 MiB (< 2.5 MiB), but document itself exceeds 2 MiB (2097152 bytes)
        String bigValue = "a".repeat(2_097_200);
        String body = "{\"title\":\"big\",\"document\":{\"data\":\"" + bigValue + "\"}}";
        HttpResponse<String> resp = send("POST", "/api/maps", body, auth);
        assertThat(resp.statusCode()).isEqualTo(413);
        assertThat(parseJson(resp).at("/error/code").asText()).isEqualTo("TOO_LARGE");
    }

    @Test
    void oversizedBodyWithContentLengthReturns413() throws Exception {
        String cookie = extractSessionCookie(registerUser("BigBodyCL", "StrongPass123", "10.0.2.2"));
        String body = "{\"title\":\"huge\",\"document\":{\"data\":\"" + "x".repeat(2_700_000) + "\"}}";
        HttpResponse<String> resp = send("POST", "/api/maps", body, Map.of("Cookie", cookie));
        assertThat(resp.statusCode()).isEqualTo(413);
        assertThat(parseJson(resp).at("/error/code").asText()).isEqualTo("TOO_LARGE");
    }

    @Test
    void oversizedChunkedRequestWithoutContentLengthReturns413() throws Exception {
        String cookie = extractSessionCookie(registerUser("BigChunked", "StrongPass123", "10.0.2.3"));

        try (Socket socket = new Socket("127.0.0.1", port)) {
            socket.setSoTimeout((int) Duration.ofSeconds(15).toMillis());
            OutputStream out = socket.getOutputStream();

            String headers = "POST /api/maps HTTP/1.1\r\n"
                    + "Host: 127.0.0.1:" + port + "\r\n"
                    + "X-LDM-Proxy-Secret: " + TEST_PROXY_SECRET + "\r\n"
                    + "X-LDM-Request: 1\r\n"
                    + "Content-Type: application/json\r\n"
                    + "Cookie: " + cookie + "\r\n"
                    + "Transfer-Encoding: chunked\r\n"
                    + "\r\n";
            out.write(headers.getBytes(StandardCharsets.US_ASCII));

            byte[] chunkPayload = "a".repeat(32768).getBytes(StandardCharsets.US_ASCII);
            String chunkSizeHex = Integer.toHexString(chunkPayload.length) + "\r\n";
            int sent = 0;
            byte[] prefix = "{\"title\":\"c\",\"document\":{\"d\":\"".getBytes(StandardCharsets.US_ASCII);
            out.write((Integer.toHexString(prefix.length) + "\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(prefix);
            out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
            sent += prefix.length;

            // Stream chunks totaling > 2.5 MiB without Content-Length
            while (sent <= 2_700_000) {
                try {
                    out.write(chunkSizeHex.getBytes(StandardCharsets.US_ASCII));
                    out.write(chunkPayload);
                    out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
                    sent += chunkPayload.length;
                } catch (Exception ignored) {
                    // Server may close socket early after sending 413 with Connection: close
                    break;
                }
            }
            out.flush();

            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            String statusLine = reader.readLine();
            assertThat(statusLine).contains("413");
        }
    }
}
