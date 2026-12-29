package support;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/** Values that are new each time a test runs, so a second run doesn't meet the first one's data. */
public final class Unique {
    private Unique() {
    }

    /** test-1a2b3c4d5e6f@example.com, at most {@code longest} characters. */
    public static String email(int longest) {
        String domain = "@example.com";
        return part("test-", longest - domain.length()) + domain;
    }

    public static String text(String prefix, int longest) {
        return part(prefix, longest);
    }

    public static String digits(int count) {
        StringBuilder out = new StringBuilder();
        while (out.length() < count) {
            out.append(Math.abs(UUID.randomUUID().getMostSignificantBits() % 1_000_000_000_000L));
        }
        // No leading zero, so it also works as a number.
        String digits = out.substring(0, count);
        return digits.startsWith("0") ? "1" + digits.substring(1) : digits;
    }

    public static String uuid() {
        return UUID.randomUUID().toString();
    }

    /** The current time: 2026-01-31T09:30:00Z. */
    public static String now() {
        return Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
    }

    /** The current time in milliseconds. */
    public static String epoch() {
        return String.valueOf(System.currentTimeMillis());
    }

    /** The current time in whole seconds. */
    public static String seconds() {
        return String.valueOf(System.currentTimeMillis() / 1000);
    }

    /** The date {@code days} from today: 2026-01-31. */
    public static String day(int days) {
        return LocalDate.now().plusDays(days).toString();
    }

    private static String part(String prefix, int longest) {
        String random = UUID.randomUUID().toString().replace("-", "");
        int room = longest - prefix.length();
        if (room < 6) {
            return random.substring(0, Math.max(1, Math.min(longest, random.length())));
        }
        return prefix + random.substring(0, Math.min(12, room));
    }
}
