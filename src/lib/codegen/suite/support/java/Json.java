package support;

import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.MissingNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/** JSON with every digit kept: 10.00 stays 10.00, and a 20-digit ID stays whole. */
public final class Json {
    private static final ObjectMapper MAPPER = new ObjectMapper()
            .setNodeFactory(JsonNodeFactory.withExactBigDecimals(true))
            .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(JsonGenerator.Feature.WRITE_BIGDECIMAL_AS_PLAIN);

    private Json() {
    }

    public static JsonNode parse(String text) {
        try {
            return MAPPER.readTree(text);
        } catch (JsonProcessingException e) {
            // The parser's own error quotes the text, which can hold a secret.
            throw new IllegalArgumentException("This is not JSON: " + Env.shorten(Env.maskAnswer(text), 300));
        }
    }

    /** An answer that may not be JSON yet, while a test waits for one: a missing node when it isn't. */
    public static JsonNode maybe(String text) {
        try {
            return text == null || text.trim().isEmpty() ? MissingNode.getInstance() : parse(text);
        } catch (IllegalArgumentException e) {
            return MissingNode.getInstance();
        }
    }

    public static String write(Object value) {
        try {
            return MAPPER.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("Could not write the value as JSON");
        }
    }

    /** Any value as a JSON node: text, numbers, true, null, a list, an object of your own. */
    public static JsonNode node(Object value) {
        return value instanceof JsonNode ? (JsonNode) value : MAPPER.valueToTree(value);
    }

    /** The value for an address or a header: text without its quotes, anything else as JSON. */
    public static String text(JsonNode value) {
        return value.isTextual() ? value.textValue() : write(value);
    }

    /** The value at a JSON Pointer such as /items/0/sku; a missing node when there is none. */
    public static JsonNode at(JsonNode root, String pointer) {
        return root == null ? MissingNode.getInstance() : root.at(pointer);
    }

    /** Puts a value at a pointer. A new name is added; a parent or a list position that isn't there stops the test. */
    static JsonNode set(JsonNode root, String pointer, Object value) {
        if (pointer.isEmpty()) {
            return node(value);
        }
        List<String> path = path(pointer);
        String last = path.get(path.size() - 1);
        JsonNode parent = root.at(pointer.substring(0, pointer.lastIndexOf('/')));
        if (parent instanceof ObjectNode) {
            ((ObjectNode) parent).set(last, node(value));
        } else if (parent instanceof ArrayNode && last.matches("\\d+") && Integer.parseInt(last) < parent.size()) {
            ((ArrayNode) parent).set(Integer.parseInt(last), node(value));
        } else {
            throw noPlace(pointer);
        }
        return root;
    }

    static void remove(JsonNode root, String pointer) {
        List<String> path = path(pointer);
        String last = path.get(path.size() - 1);
        JsonNode parent = root.at(pointer.substring(0, pointer.lastIndexOf('/')));
        if (parent instanceof ObjectNode) {
            ((ObjectNode) parent).remove(last);
        } else if (parent instanceof ArrayNode && last.matches("\\d+") && Integer.parseInt(last) < parent.size()) {
            ((ArrayNode) parent).remove(Integer.parseInt(last));
        } else {
            throw noPlace(pointer);
        }
    }

    private static IllegalArgumentException noPlace(String pointer) {
        return new IllegalArgumentException("The body has no place for " + pointer);
    }

    static List<String> path(String pointer) {
        List<String> out = new ArrayList<>();
        for (String part : pointer.substring(1).split("/", -1)) {
            out.add(part.replace("~1", "/").replace("~0", "~"));
        }
        return out;
    }

    /** Whether two values are equal as JSON: numbers by value (10.50 is 10.5), "5" is not 5, missing is not null. */
    public static boolean same(JsonNode a, JsonNode b) {
        if (a.isNumber() && b.isNumber()) {
            return number(a).compareTo(number(b)) == 0;
        }
        if (a.isArray() && b.isArray() && a.size() == b.size()) {
            for (int i = 0; i < a.size(); i++) {
                if (!same(a.get(i), b.get(i))) {
                    return false;
                }
            }
            return true;
        }
        if (a.isObject() && b.isObject() && a.size() == b.size()) {
            for (Iterator<String> names = a.fieldNames(); names.hasNext(); ) {
                String name = names.next();
                if (!b.has(name) || !same(a.get(name), b.get(name))) {
                    return false;
                }
            }
            return true;
        }
        return a.equals(b);
    }

    static BigDecimal number(JsonNode value) {
        return value.isIntegralNumber() ? new BigDecimal(new BigInteger(value.asText())) : value.decimalValue();
    }
}
