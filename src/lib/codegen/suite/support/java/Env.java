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
    private static final String SECRET_NAME = "(?:token|secret|passw|pwd|passphrase|passcode|api.?key|private.?key|access.?key|session|credential|jwt|signature|csrf|xsrf|cookie|otp|cvv|bearer|auth(?!or)|(?<![a-z])(?:sid|pin|pass)(?![a-z]))";
    /** The rest of such a name. */
    private static final String NAMED = SECRET_NAME + "[\\w.\\[\\]-]{0,40}";
    /** Stands before and after the $NAME of a known secret until the rest is hidden, so that only that counts as done. */
    private static final String FROM = "\uE000";
    private static final String TO = "\uE001";
    /** A value that is hidden already. */
    private static final String KNOWN = "(?!" + FROM + "|\\*{4})";

    /** Where an answer keeps a value under such a name, and what a report shows of it. */
    private static final String[][] SECRET_PLACES = {
            // JSON, also inside a string of JSON; then lists and objects.
            {NAMED + "\"\\s*:\\s*\")(?!\")" + KNOWN + "[^\"\\\\]*+(?:\\\\.[^\"\\\\]*+)*+", "$1****"},
            {NAMED + "\\\\+\"\\s*:\\s*\\\\+\")" + KNOWN + "(?:[^\"\\\\]|\\\\+[^\"\\\\])++", "$1****"},
            {NAMED + "\\\\*\"\\s*:\\s*\\[)[^\\]]++", "$1****"},
            {NAMED + "\\\\*\"\\s*:\\s*\\{)[^{}]*+(?:\\{[^{}]*+\\}[^{}]*+)*+", "$1****"},
            {"\"(?:name|key|field)\"\\s*:\\s*\"[\\w.-]{0,40}" + NAMED + "\"[^{}]{0,200}?\"value\"\\s*:\\s*\")" + KNOWN + "[^\"]++", "$1****"},
            // XML, and the fields of an HTML form.
            {"<((?:[\\w.-]{1,40}:)?[\\w.-]{0,40}" + NAMED + ")(?:\\s[^<>]*)?(?<!/)>)(?!" + FROM + "[^<]*<)(?s:.*?)(?=</\\2>)", "$1****"},
            {"\\b(?:name|id)=[\"'][\\w.-]{0,40}" + NAMED + "[\"'][^<>]{0,200}?\\b(?:value|content)=[\"'])" + KNOWN + "[^\"'<>]++", "$1****"},
            {"\\b(?:value|content)=[\"'])" + KNOWN + "[^\"'<>]++(?=[\"'][^<>]{0,200}?\\b(?:name|id)=[\"'][\\w.-]{0,40}" + SECRET_NAME + ")", "$1****"},
            // name=value and name: value.
            {NAMED + "\\\\*[\"']?\\s*[:=]\\s*[\"']?)(?!" + FROM + "|\\*{4}|[\\\\{\\[]|null\\b|true\\b|false\\b)[^\"',;&}\\]<\\s]++", "$1****"},
            {"[?&](?:code|state|key|sig)=)[^&\\s\"'<]++", "$1****"},
            {"\\b(?:Bearer|Basic) )(?!" + FROM + ")[\\w.~+/=-]{8,}+", "$1****"},
            {"://[^\\s/:@\"'<>]{1,100}:)" + KNOWN + "[^\\s/@\"'<>]++(?=@)", "$1****"},
            {")eyJ[\\w-]{5,}+\\.[\\w-]++(?:\\.[\\w-]*+)?", "$1****"},
    };

    /**
     * An answer, or a message that quotes one, for a report: known secrets by name, and any field that looks like a
     * secret as ****, since an answer can hold a token no test has read yet.
     */
    public static String maskAnswer(String text) {
        String out = mask(text, FROM + "$", TO);
        for (int i = 0; out != null && i < SECRET_PLACES.length; i++) {
            out = out.replaceAll("(?i)(" + SECRET_PLACES[i][0], SECRET_PLACES[i][1]);
        }
        return out == null ? null : out.replaceAll("[" + FROM + TO + "]", "");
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
                String pattern = secret.getKey().length() < 6
                        ? "(?<=[\"=:>/]|[:=] )" + form + "(?=[\"'&,;}<\\\\\\s/?]|$)"
                        : form;
                out = out.replaceAll(pattern, name);
            }
        }
        return out;
    }

    /** The ways a value can be written, as patterns: in JSON or as it is, in an address or a form, and in XML. */
    private static List<String> forms(String value) {
        List<String> forms = new ArrayList<>();
        forms.add(escapedAnyWay(value));
        for (String form : new String[] {formText(value), urlText(value), xmlText(value)}) {
            // %2F and %2f are the same sign.
            String pattern = Pattern.quote(form).replaceAll("%[0-9A-F]{2}", "\\\\E(?i:$0)\\\\Q");
            if (!form.equals(value) && !forms.contains(pattern)) {
                forms.add(pattern);
            }
        }
        return forms;
    }

    /** Servers differ in what they escape in JSON ("/", "+", "é"), and a body quoted in a string is escaped twice. */
    private static String escapedAnyWay(String value) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < value.length(); ) {
            int c = value.codePointAt(i);
            int from = i;
            i += Character.charCount(c);
            if (c < 128 && Character.isLetterOrDigit(c)) {
                out.append((char) c);
                continue;
            }
            if (c == '\\') {
                while (i < value.length() && value.charAt(i) == c) {
                    i++;
                }
                // A run of backslashes is one step: each can be doubled, however many there are.
                out.append(String.format("(?:\\\\{%1$d,}|(?:\\\\+u005(?i:c)){%1$d})", i - from));
                continue;
            }
            String sign = value.substring(from, i);
            int at = "\n\r\t".indexOf(c);
            out.append("(?:").append(c == '"' || c == '/' ? "\\\\*" + sign : Pattern.quote(sign))
                    .append(at < 0 ? "" : "|\\\\+" + "nrt".charAt(at)).append('|');
            for (char unit : sign.toCharArray()) {
                out.append(String.format("\\\\+u(?i:%04x)", (int) unit));
            }
            out.append(')');
        }
        return out.toString();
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
                //@if theirEnvironments
                if (!Files.isRegularFile(file) && java.util.Arrays.asList(OTHER_ENVIRONMENTS).contains(environment)) {
                    throw new IllegalStateException("TEST_ENV is " + environment + ", but there is no " + file + " file with its values");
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
