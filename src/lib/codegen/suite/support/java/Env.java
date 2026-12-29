package support;

import java.io.IOException;
import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Settings and secrets: environment variables first, then a .env file in the folder the tests run from (.env.qa
 * before .env when TEST_ENV=qa). Every secret read here is hidden in failure messages.
 */
public final class Env {
    private static final Map<String, String> SECRETS = new LinkedHashMap<>();
    private static Map<String, String> dotEnv;

    private Env() {
    }

    /** A secret: the test stops when it isn't set. */
    public static String env(String name) {
        String value = read(name);
        if (value == null) {
            throw new IllegalStateException("Set the " + name + " environment variable or add it to a .env file");
        }
        // A line break at the end comes from the file or command that set it, and no header can carry one.
        return secret(name, value.replaceAll("[\\r\\n]+$", ""));
    }

    /** A value that changes by environment. With no fallback, the test stops when it isn't set. */
    public static String setting(String name, String fallback) {
        String value = read(name);
        if (value == null && fallback == null) {
            throw new IllegalStateException("Set " + name + " as an environment variable or in a .env file");
        }
        return value == null ? fallback : value.trim();
    }

    /** A setting that has to be a number, as it is written. */
    public static String settingNumber(String name, String fallback) {
        String value = setting(name, fallback);
        if (!value.matches("-?(0|[1-9]\\d*)(\\.\\d+)?([eE][+-]?\\d+)?")) {
            throw new IllegalStateException(name + " has to be a number");
        }
        return value;
    }

    /** Remembers a secret, such as a token from an answer, so messages show $NAME in its place. */
    public static synchronized String secret(String name, String value) {
        if (value != null && !value.isEmpty()) {
            SECRETS.put(value, name);
        }
        return value;
    }

    /** The Authorization header of a user name and password. */
    public static String basic(String user, String password) {
        String login = Base64.getEncoder().encodeToString((user + ":" + password).getBytes(StandardCharsets.UTF_8));
        secret("BASIC_LOGIN", login);
        return "Basic " + login;
    }

    /** {@code text} with every known secret replaced by its name. */
    public static String mask(String text) {
        return mask(text, "$", "");
    }

    /** Words in the name of a field, a header or a cookie whose value is nobody's business. */
    private static final String SECRET_NAME = "(?:token|secret|passw|pwd|api.?key|session|credential|jwt|signature|csrf|xsrf|cookie|otp|cvv|auth(?!or)|(?<![a-z])(?:sid|pin)(?![a-z]))";

    /**
     * An answer, or a message that quotes one, for a report: known secrets by name, and any field that looks like a
     * secret as ****, since an answer can hold a token no test has read yet.
     */
    public static String maskAnswer(String text) {
        return text == null ? null : mask(text)
                .replaceAll("(?i)(\"[\\w.-]{0,40}" + SECRET_NAME + "[\\w.-]{0,40}\"\\s*:\\s*\")(?![$\"])[^\"\\\\]*+(?:\\\\.[^\"\\\\]*+)*+", "$1****")
                .replaceAll("(?i)([\\w-]{0,40}" + SECRET_NAME + "[\\w-]{0,40}[\"']?\\s*[:=]\\s*[\"']?)"
                        + "(?!\\$|\\*{4}|[{\\[]|null\\b|true\\b|false\\b)[^\"',;&}\\]\\s]+", "$1****")
                .replaceAll("(?i)([?&](?:code|state|key|sig)=)[^&\\s\"'<]+", "$1****")
                .replaceAll("(?i)\\b(Bearer|Basic) (?!\\$)[\\w.~+/=-]{8,}", "$1 ****")
                .replaceAll("eyJ[\\w-]{5,}\\.[\\w-]+(\\.[\\w-]*)?", "****");
    }

    /** What a report shows of the value called {@code name}: nothing when the name says it is a secret. */
    public static String shown(String name, String value) {
        return Pattern.compile("(?i)" + SECRET_NAME).matcher(name).find() ? "****" : shorten(maskAnswer(value), 300);
    }

    /** The start of an answer. Secrets are hidden first, so that none is cut in two and half of it shown. */
    static String shorten(String masked, int longest) {
        return masked == null ? "" : masked.length() > longest ? masked.substring(0, longest) + "…" : masked;
    }

    static synchronized String mask(String text, String before, String after) {
        if (text == null) {
            return null;
        }
        List<Map.Entry<String, String>> secrets = new ArrayList<>(SECRETS.entrySet());
        secrets.sort(Comparator.comparingInt((Map.Entry<String, String> e) -> e.getKey().length()).reversed());
        String out = text;
        for (Map.Entry<String, String> secret : secrets) {
            String name = Matcher.quoteReplacement(before + secret.getValue() + after);
            for (String form : forms(secret.getKey())) {
                // A short secret ("1234") would garble ordinary text, so it is hidden only where a value stands.
                String pattern = form.length() < 6
                        ? "(?<=[\"=:>]|[:=] )" + Pattern.quote(form) + "(?=[\"&,;}<\\s]|$)"
                        : Pattern.quote(form);
                out = out.replaceAll(pattern, name);
            }
        }
        return out;
    }

    /** The ways a value can be written: as it is, in JSON, in an address or a form, and in XML. */
    private static List<String> forms(String value) {
        List<String> forms = new ArrayList<>();
        forms.add(value);
        String json = jsonText(value);
        for (String form : new String[] {json, json.replace("/", "\\/"), ascii(json), formText(value), urlText(value), xmlText(value)}) {
            if (!forms.contains(form)) {
                forms.add(form);
            }
        }
        return forms;
    }

    /** A value inside a JSON string, with its quotes and line breaks escaped. */
    public static String jsonText(String value) {
        StringBuilder out = new StringBuilder();
        for (char c : value.toCharArray()) {
            if (c == '"' || c == '\\') {
                out.append('\\').append(c);
            } else if (c < ' ') {
                out.append(String.format("\\u%04x", (int) c));
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }

    /** The same with every other sign as \\uXXXX, as some servers write it. */
    private static String ascii(String json) {
        StringBuilder out = new StringBuilder();
        for (char c : json.toCharArray()) {
            out.append(c > '~' || "=<>&'".indexOf(c) >= 0 ? String.format("\\u%04x", (int) c) : String.valueOf(c));
        }
        return out.toString();
    }

    /** A value of a form body, encoded. */
    public static String formText(String value) {
        try {
            return URLEncoder.encode(value, "UTF-8");
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** A value in an address, encoded the way a browser does (a space becomes %20). */
    public static String urlText(String value) {
        return formText(value).replace("+", "%20").replace("*", "%2A").replace("%7E", "~");
    }

    /** A value inside an XML element or attribute, escaped. */
    public static String xmlText(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private static String read(String name) {
        String value = System.getenv(name);
        if (value == null || value.trim().isEmpty()) {
            value = dotEnv().get(name);
        }
        return value == null || value.trim().isEmpty() ? null : value;
    }

    /** The NAME=value lines of the .env files, read once. */
    private static synchronized Map<String, String> dotEnv() {
        if (dotEnv == null) {
            Map<String, String> values = new HashMap<>();
            readInto(values, Paths.get(".env"));
            String environment = System.getenv("TEST_ENV");
            if (environment != null && environment.matches("[\\w-]+")) {
                Path file = Paths.get(".env." + environment);
                //@if environments
                if (!Files.isRegularFile(file) && Files.isRegularFile(Paths.get(file + ".example"))) {
                    throw new IllegalStateException("TEST_ENV is " + environment + ", but there is no " + file + " file: copy " + file + ".example");
                }
                //@end
                readInto(values, file);
            }
            dotEnv = values;
        }
        return dotEnv;
    }

    private static void readInto(Map<String, String> values, Path file) {
        if (!Files.isRegularFile(file)) {
            return;
        }
        try {
            for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
                String entry = line.replace("\uFEFF", "").trim().replaceFirst("^export\\s+", "");
                int eq = entry.indexOf('=');
                if (entry.startsWith("#") || eq < 1) {
                    continue;
                }
                String value = entry.substring(eq + 1).trim();
                // "quoted" or 'quoted' (an optional # comment after it), else up to a # comment
                Matcher quoted = Pattern.compile("^([\"'])(.*?)\\1(\\s+#.*)?$").matcher(value);
                value = quoted.matches() ? quoted.group(2) : value.replaceAll("(^|\\s+)#.*$", "");
                values.put(entry.substring(0, eq).trim(), value);
            }
        } catch (IOException e) {
            throw new IllegalStateException("Could not read " + file, e);
        }
    }
}
