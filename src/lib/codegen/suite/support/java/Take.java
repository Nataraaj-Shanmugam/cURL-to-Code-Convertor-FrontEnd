package support;

//@if json
import com.fasterxml.jackson.databind.JsonNode;
//@end

/** Takes a value from an answer for a later step. A value that isn't there fails here, where it starts. */
public final class Take {
    private Take() {
    }

    //@if json
    /** The value at a JSON Pointer, with its type and all its digits. */
    public static JsonNode body(String step, int status, String body, String pointer) {
        return found(step, status, body, pointer, Json.at(parse(step, status, body), pointer));
    }

    /** From the list at {@code list}: {@code then} of the first item whose {@code field} equals {@code value}. */
    public static JsonNode body(String step, int status, String body, String list, String field, Object value, String then) {
        for (JsonNode item : Json.at(parse(step, status, body), list)) {
            if (Json.same(item.at(field), Json.node(value))) {
                return found(step, status, body, then, item.at(then));
            }
        }
        throw missing(step, status, body, "item in " + (list.isEmpty() ? "the list" : list) + " with " + field + " " + Json.write(Json.node(value)));
    }

    private static JsonNode parse(String step, int status, String body) {
        try {
            return Json.parse(body);
        } catch (IllegalArgumentException e) {
            throw new AssertionError("the answer to \"" + step + "\" is not JSON (" + status + " " + Env.shorten(Env.maskAnswer(body), 300) + ")");
        }
    }

    private static JsonNode found(String step, int status, String body, String what, JsonNode value) {
        if (value.isMissingNode() || value.isNull()) {
            throw missing(step, status, body, what);
        }
        return value;
    }

    //@end
    /** A header or cookie of the answer. */
    public static String value(String step, int status, String body, String what, String value) {
        if (value == null || value.isEmpty()) {
            throw missing(step, status, body, what);
        }
        return value;
    }

    private static AssertionError missing(String step, int status, String body, String what) {
        return new AssertionError("no " + what + " in the answer to \"" + step + "\" (" + status + " " + Env.shorten(Env.maskAnswer(body), 300) + ")");
    }
}
