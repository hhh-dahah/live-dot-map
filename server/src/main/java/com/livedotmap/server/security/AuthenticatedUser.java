package com.livedotmap.server.security;

public record AuthenticatedUser(String id, String username, String tokenHash) {
}
