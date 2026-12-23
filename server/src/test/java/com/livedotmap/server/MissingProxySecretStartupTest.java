package com.livedotmap.server;

import org.junit.jupiter.api.Test;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;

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
}
