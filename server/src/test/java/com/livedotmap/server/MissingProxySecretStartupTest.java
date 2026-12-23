package com.livedotmap.server;

import org.junit.jupiter.api.Test;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MissingProxySecretStartupTest {

    @Test
    void startupFailsWhenProxySecretMissing() {
        String testUrl = IntegrationTestBase.resolveConfig("LDM_TEST_DATASOURCE_URL", null);
        String username = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_USERNAME", null);
        String password = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_PASSWORD", null);

        assertThatThrownBy(() -> new SpringApplicationBuilder(LiveDotMapServerApplication.class)
                .web(WebApplicationType.NONE)
                .properties(
                        "spring.datasource.url=" + testUrl,
                        "spring.datasource.username=" + username,
                        "spring.datasource.password=" + password,
                        "spring.sql.init.mode=never",
                        "ldm.proxy-secret="
                )
                .run())
                .hasRootCauseMessage("LDM_PROXY_SECRET must be configured before starting the server.");
    }

    @Test
    void startupFailsWhenProxySecretShorterThan32Bytes() {
        String testUrl = IntegrationTestBase.resolveConfig("LDM_TEST_DATASOURCE_URL", null);
        String username = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_USERNAME", null);
        String password = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_PASSWORD", null);

        assertThatThrownBy(() -> new SpringApplicationBuilder(LiveDotMapServerApplication.class)
                .web(WebApplicationType.NONE)
                .run(
                        "--spring.datasource.url=" + testUrl,
                        "--spring.datasource.username=" + username,
                        "--spring.datasource.password=" + password,
                        "--spring.sql.init.mode=never",
                        "--ldm.proxy-secret=" + "a".repeat(31)
                ))
                .hasRootCauseInstanceOf(IllegalStateException.class)
                .hasStackTraceContaining("32 bytes");
    }

    @Test
    void startupFailsWhenMultiByteProxySecretShorterThan32Bytes() {
        String testUrl = IntegrationTestBase.resolveConfig("LDM_TEST_DATASOURCE_URL", null);
        String username = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_USERNAME", null);
        String password = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_PASSWORD", null);

        // 10 Chinese characters = 30 UTF-8 bytes (< 32 bytes)
        assertThatThrownBy(() -> new SpringApplicationBuilder(LiveDotMapServerApplication.class)
                .web(WebApplicationType.NONE)
                .run(
                        "--spring.datasource.url=" + testUrl,
                        "--spring.datasource.username=" + username,
                        "--spring.datasource.password=" + password,
                        "--spring.sql.init.mode=never",
                        "--ldm.proxy-secret=" + "密".repeat(10)
                ))
                .hasRootCauseInstanceOf(IllegalStateException.class)
                .hasStackTraceContaining("32 bytes");
    }

    @Test
    void startupSucceedsWhenProxySecretIsExactly32Bytes() {
        String testUrl = IntegrationTestBase.resolveConfig("LDM_TEST_DATASOURCE_URL", null);
        String username = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_USERNAME", null);
        String password = IntegrationTestBase.resolveConfig("SPRING_DATASOURCE_PASSWORD", null);

        assertThatCode(() -> {
            try (var ctx = new SpringApplicationBuilder(LiveDotMapServerApplication.class)
                    .web(WebApplicationType.NONE)
                    .run(
                            "--spring.datasource.url=" + testUrl,
                            "--spring.datasource.username=" + username,
                            "--spring.datasource.password=" + password,
                            "--spring.sql.init.mode=never",
                            "--ldm.proxy-secret=" + "b".repeat(32)
                    )) {
                // Started successfully with 32-byte secret
            }
        }).doesNotThrowAnyException();
    }
}
