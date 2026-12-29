package support;

import java.util.Map;

/**
 * Your own code. sign() is the last step before a request is sent: it gets everything a signature covers and returns
 * the headers to add. This file is yours: keep it when you generate the project again.
 */
public final class Custom {
    /** What sign() returns: headers to add, and the body to send (the one it got, unless it has to change). */
    public static final class Signed {
        final Map<String, String> headers;
        final String body;

        public Signed(Map<String, String> headers, String body) {
            this.headers = headers;
            this.body = body;
        }
    }

    private Custom() {
    }

    //@if signHeaders
    // Headers the request came with that this has to make: SIGNED_HEADERS
    //@end
    public static Signed sign(String method, String path, Map<String, String> headers, String body) {
        throw new UnsupportedOperationException("Fill in Custom.sign");
    }
}
