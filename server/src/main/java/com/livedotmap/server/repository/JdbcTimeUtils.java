package com.livedotmap.server.repository;

import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Calendar;
import java.util.TimeZone;

final class JdbcTimeUtils {
    private static final TimeZone UTC = TimeZone.getTimeZone("UTC");

    private JdbcTimeUtils() {
    }

    static Instant truncateMillis(Instant instant) {
        return instant.truncatedTo(ChronoUnit.MILLIS);
    }

    static void setInstant(PreparedStatement ps, int index, Instant instant) throws SQLException {
        Calendar utcCal = Calendar.getInstance(UTC);
        ps.setTimestamp(index, Timestamp.from(truncateMillis(instant)), utcCal);
    }

    static Instant getInstant(ResultSet rs, String column) throws SQLException {
        Calendar utcCal = Calendar.getInstance(UTC);
        Timestamp ts = rs.getTimestamp(column, utcCal);
        return ts == null ? null : ts.toInstant();
    }
}
