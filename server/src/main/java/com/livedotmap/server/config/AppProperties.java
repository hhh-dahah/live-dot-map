package com.livedotmap.server.config;

import jakarta.annotation.PostConstruct;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;

@Component
@ConfigurationProperties(prefix = "ldm")
public class AppProperties {
    private static final int MIN_PROXY_SECRET_BYTES = 32;

    private String proxySecret = "";
    private boolean cookieSecure = true;

    @PostConstruct
    void validate() {
        if (proxySecret == null || proxySecret.isBlank()) {
            throw new IllegalStateException("LDM_PROXY_SECRET must be configured before starting the server.");
        }
        int byteLength = proxySecret.getBytes(StandardCharsets.UTF_8).length;
        if (byteLength < MIN_PROXY_SECRET_BYTES) {
            throw new IllegalStateException(
                    "LDM_PROXY_SECRET must be at least 32 bytes (UTF-8); got " + byteLength + " bytes.");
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
