package com.livedotmap.server.config;

import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;

@Component
@ConfigurationProperties(prefix = "ldm")
public class AppProperties {
    private static final Logger log = LoggerFactory.getLogger(AppProperties.class);

    private String proxySecret = "";
    private boolean cookieSecure = true;

    @PostConstruct
    void validate() {
        if (proxySecret == null || proxySecret.isBlank()) {
            throw new IllegalStateException("LDM_PROXY_SECRET must be configured before starting the server.");
        }
        int byteLength = proxySecret.getBytes(StandardCharsets.UTF_8).length;
        if (byteLength < 32) {
            log.warn("LDM_PROXY_SECRET is shorter than 32 bytes ({} bytes); use at least 32 random bytes in production.", byteLength);
        }
    }

    public String getProxySecret() {
        return proxySecret;
    }

    public void setProxySecret(String proxySecret) {
        this.proxySecret = proxySecret;
    }

    public boolean isCookieSecure() {
        return cookieSecure;
    }

    public void setCookieSecure(boolean cookieSecure) {
        this.cookieSecure = cookieSecure;
    }
}
