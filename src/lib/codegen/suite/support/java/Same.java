package support;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.hamcrest.Description;
import org.hamcrest.Matcher;
import org.hamcrest.BaseMatcher;

/** Matchers for REST Assured, which hands numbers back as Integer, Long, BigInteger or BigDecimal by their size. */
public final class Same {
    private Same() {
    }

    /** Equal as JSON: numbers by value (10.50 is 10.5), everything else exactly. */
    public static Matcher<Object> as(Object expected) {
        return matcher("is " + Env.mask(Json.write(Json.node(expected))),
                actual -> Json.same(Json.node(actual), Json.node(expected)));
    }

    /** Equal to the value the request was sent with, when it was sent with one. */
    public static Matcher<Object> sent(JsonNode value) {
        return value.isMissingNode() ? matcher("anything", actual -> true) : as(value);
    }

    /** The same for a value from the address, a header or a form, which is text on its way out. */
    public static Matcher<Object> sentText(String value) {
        return matcher("is " + (value == null ? "anything" : Env.mask(value)),
                actual -> value == null || actual != null && Json.text(Json.node(actual)).equals(value));
    }

    /** "uuid", "date", "date-time" or "email". */
    public static Matcher<Object> format(String format) {
        String pattern = format.equals("uuid") ? "[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
                : format.equals("date") ? "\\d{4}-\\d{2}-\\d{2}"
                : format.equals("date-time")
                        ? "\\d{4}-\\d{2}-\\d{2}[Tt ]\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?([Zz]|[+-]\\d{2}:?\\d{2})?"
                : "[^@\\s]+@[^@\\s]+";
        return matcher("is a " + format, actual -> actual instanceof String && ((String) actual).matches(pattern));
    }

    /** Missing, null or an empty list: GraphQL lists what went wrong under "errors". */
    public static Matcher<Object> nothing() {
        return matcher("is not there", actual -> actual == null || actual instanceof List && ((List<?>) actual).isEmpty());
    }

    /** An object or list without {@code key}. */
    public static Matcher<Object> without(Object key) {
        return matcher("has no " + key, actual -> at(actual, key) == MISSING);
    }

    public static Matcher<Object> above(String number) {
        return matcher("is above " + number, actual -> actual instanceof Number && compare(actual, number) > 0);
    }

    public static Matcher<Object> below(String number) {
        return matcher("is below " + number, actual -> actual instanceof Number && compare(actual, number) < 0);
    }

    /** An object (or a list, with a position) that has {@code key}. */
    public static Matcher<Object> has(Object key) {
        return matcher("has " + key, actual -> at(actual, key) != MISSING);
    }

    /** An object whose {@code key} has this type when it is there. */
    public static Matcher<Object> optional(Object key, Class<?> type) {
        return matcher("has " + key + " as " + type.getSimpleName() + ", or not at all", actual -> {
            Object value = at(actual, key);
            return value == MISSING || type.isInstance(value);
        });
    }

    private static final Object MISSING = new Object();

    private static Object at(Object holder, Object key) {
        if (holder instanceof Map && ((Map<?, ?>) holder).containsKey(String.valueOf(key))) {
            return ((Map<?, ?>) holder).get(String.valueOf(key));
        }
        if (holder instanceof List && key instanceof Integer && (Integer) key < ((List<?>) holder).size()) {
            return ((List<?>) holder).get((Integer) key);
        }
        return MISSING;
    }

    private static int compare(Object actual, String number) {
        return new BigDecimal(actual.toString()).compareTo(new BigDecimal(number));
    }

    private interface Test {
        boolean on(Object actual);
    }

    private static Matcher<Object> matcher(String description, Test test) {
        return new BaseMatcher<Object>() {
            @Override
            public boolean matches(Object actual) {
                return test.on(actual);
            }

            @Override
            public void describeTo(Description out) {
                out.appendText(description);
            }
        };
    }
}
