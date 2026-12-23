import java.sql.DriverManager;

class CloudPreviewFixture {
    public static void main(String[] args) throws Exception {
        String url = System.getenv("SPRING_DATASOURCE_URL");
        String target = System.getenv("I1_TARGET");
        boolean isolated = "l3".equals(target) || "a3".equals(target);
        String database = isolated ? "livedotmap_" + target : "livedotmap";
        if (url == null || !url.matches("jdbc:mysql://127\\.0\\.0\\.1:3307/(?:" + database
                + "|livedotmap_preview_[a-f0-9]{12})(?:\\?.*)?")) {
            throw new IllegalArgumentException("Expected the selected local fixture database or an isolated preview database");
        }
        if (args.length < 2 || !args[0].matches("expire|cleanup")) {
            throw new IllegalArgumentException("Expected expire or cleanup and fixture usernames");
        }
        String sql = args[0].equals("expire")
            ? "UPDATE sessions SET expires_at = '2000-01-01' WHERE user_id = (SELECT id FROM users WHERE username_lower = ?)"
            : "DELETE FROM users WHERE username_lower = ?";
        String fixtureUser = isolated && args[0].equals("cleanup")
            ? "(?:i1[a-f0-9]{12}[ab]|l3_[a-f0-9]{14})"
            : "i1[a-f0-9]{12}[ab]";
        for (int i = 1; i < args.length; i++) {
            if (!args[i].matches(fixtureUser)) throw new IllegalArgumentException("Not a fixture account");
        }
        DriverManager.setLoginTimeout(5);
        try (var db = DriverManager.getConnection(url, System.getenv("SPRING_DATASOURCE_USERNAME"),
                System.getenv("SPRING_DATASOURCE_PASSWORD"));
             var stmt = db.prepareStatement(sql)) {
            stmt.setQueryTimeout(5);
            for (int i = 1; i < args.length; i++) {
                stmt.setString(1, args[i]);
                int changed = stmt.executeUpdate();
                if (args[0].equals("expire") && changed == 0) throw new IllegalStateException("No session expired");
            }
        }
    }
}
