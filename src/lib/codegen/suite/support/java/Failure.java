package support;

/** A failure as the reports show it: no secret in its message, and the raw error left out, since it can quote one. */
final class Failure extends AssertionError {
    private static final long serialVersionUID = 1L;

    private Failure(String message) {
        super(message);
    }

    static Throwable of(Throwable raw) {
        if (raw instanceof Failure) {
            return raw;
        }
        String kind = raw instanceof AssertionError ? "" : raw.getClass().getSimpleName() + ": ";
        Failure out = new Failure(kind + Env.maskAnswer(String.valueOf(raw.getMessage())) + Curl.repeat());
        out.setStackTrace(raw.getStackTrace());
        for (Throwable other : raw.getSuppressed()) {
            AssertionError also = new AssertionError(Env.maskAnswer(String.valueOf(other.getMessage())));
            also.setStackTrace(other.getStackTrace());
            out.addSuppressed(also);
        }
        return out;
    }
}
