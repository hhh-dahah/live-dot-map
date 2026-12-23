package com.livedotmap.server.config;

import com.livedotmap.server.repository.SessionRepository;
import com.livedotmap.server.security.CsrfHeaderFilter;
import com.livedotmap.server.security.ProxySecretFilter;
import com.livedotmap.server.security.RequestGuardFilter;
import com.livedotmap.server.security.SessionAuthenticationFilter;
import com.livedotmap.server.web.ApiErrorWriter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import org.springframework.security.web.session.DisableEncodeUrlFilter;

import java.time.Clock;

@Configuration
@EnableWebSecurity
public class SecurityConfig {

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(10);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            AppProperties appProperties,
            ApiErrorWriter errorWriter,
            SessionRepository sessionRepository,
            Clock clock
    ) throws Exception {
        ProxySecretFilter proxySecretFilter = new ProxySecretFilter(appProperties.getProxySecret(), errorWriter);
        CsrfHeaderFilter csrfHeaderFilter = new CsrfHeaderFilter(errorWriter);
        RequestGuardFilter requestGuardFilter = new RequestGuardFilter(errorWriter);
        SessionAuthenticationFilter sessionAuthFilter = new SessionAuthenticationFilter(sessionRepository, clock);

        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .headers(headers -> headers.cacheControl(cache -> cache.disable()))
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((req, res, authEx) ->
                                errorWriter.write(res, HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "请先登录"))
                        .accessDeniedHandler((req, res, deniedEx) ->
                                errorWriter.write(res, HttpStatus.FORBIDDEN, "FORBIDDEN", "拒绝访问"))
                )
                .addFilterBefore(proxySecretFilter, DisableEncodeUrlFilter.class)
                .addFilterAfter(csrfHeaderFilter, DisableEncodeUrlFilter.class)
                .addFilterBefore(requestGuardFilter, SecurityContextHolderFilter.class)
                .addFilterAfter(sessionAuthFilter, SecurityContextHolderFilter.class)
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.GET, "/api/health").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/register", "/api/auth/login", "/api/auth/logout").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/auth/me").authenticated()
                        .requestMatchers("/api/maps", "/api/maps/**").authenticated()
                        .anyRequest().denyAll()
                );

        return http.build();
    }
}
