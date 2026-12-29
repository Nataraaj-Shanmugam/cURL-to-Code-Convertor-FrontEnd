package support;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** The last request of each thread as a cURL command, with secrets as $NAME, so a failure can be repeated. */
public final class Curl {
    /** One request that was sent. */
    public static final class Sent {
        private final String command;
        private String answer = "";

        private Sent(String command) {
            this.command = command;
        }
    }

    private static final int LONGEST_BODY = 10_240;
    private static final ThreadLocal<Sent> LAST = new ThreadLocal<>();

    private Curl() {
    }

    /** Remembers a request. {@code form} holds the arguments of -F for a multipart body. */
    public static void remember(String method, String url, Map<String, String> headers, String body, List<String> form) {
        List<String> lines = new ArrayList<>();
        lines.add("curl -X " + method + " " + quote(url));
        headers.forEach((name, value) -> lines.add(value.isEmpty() ? "-H " + quote(name + ";") : "-H " + quote(name + ": " + value)));
        String note = "";
        if (body != null && !body.isEmpty()) {
            if (body.length() > LONGEST_BODY) {
                note = "\n(body cut, " + body.length() / 1024 + " KB in all: this command won't run as it is)";
            }
            lines.add("--data-raw " + quote(body));
        }
        form.forEach(part -> lines.add("-F " + quote(part)));
        LAST.set(new Sent(String.join(" \\\n  ", lines) + note));
        //@if logAlways
        System.out.println(LAST.get().command);
        //@end
    }

    /** Remembers the answer of the last request. */
    public static void answered(int status, String body) {
        //@if logAlways
        System.out.println("Status: " + status);
        System.out.println("Answer: " + Env.shorten(Env.maskAnswer(body), LONGEST_BODY));
        //@end
        Sent last = LAST.get();
        if (last != null) {
            last.answer = ("\nThe answer was " + status + " " + Env.shorten(Env.maskAnswer(body), 1000)).replaceAll(" $", "");
        }
    }

    static Sent last() {
        return LAST.get();
    }

    static void restore(Sent sent) {
        LAST.set(sent);
    }

    public static void forget() {
        LAST.remove();
    }

    /** What a failure message ends with; empty when nothing was sent. */
    public static String repeat() {
        Sent last = LAST.get();
        //@if logFailure
        return last == null ? "" : "\n" + last.answer + "\n\nRepeat this request:\n" + last.command + "\n";
        //@end
        //@if !logFailure
        return "";
        //@end
    }

    /** Single quotes for a bash command line, with each secret as "$NAME" outside them. */
    private static String quote(String text) {
        // Secrets are marked before a long body is cut, and no mark is cut in two.
        String marked = Env.mask(text, "\u0001", "\u0002");
        if (marked.length() > LONGEST_BODY) {
            int open = marked.lastIndexOf('\u0001', LONGEST_BODY);
            marked = marked.substring(0, open >= 0 && marked.indexOf('\u0002', open) >= LONGEST_BODY ? open : LONGEST_BODY) + "…";
        }
        return "'" + marked.replace("'", "'\\''").replaceAll("\u0001(\\w+)\u0002", "'\"\\$$1\"'") + "'";
    }
}
