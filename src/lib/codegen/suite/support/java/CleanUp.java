package support;

import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Steps that undo what a test made. They run when the test ends, the last first, also after a failure; a failed
 * clean-up is added to the first failure as "Suppressed", and reported alone when nothing else failed.
 */
public final class CleanUp implements AutoCloseable {
    /** A step that may throw. */
    public interface Step {
        void run() throws Exception;
    }

    private final Deque<Step> steps = new ArrayDeque<>();

    public void after(Step step) {
        steps.push(step);
    }

    @Override
    public void close() {
        AssertionError failure = null;
        while (!steps.isEmpty()) {
            Curl.Sent before = Curl.last();
            try {
                steps.pop().run();
            } catch (Exception | AssertionError e) {
                AssertionError own = new AssertionError("Clean-up failed: " + Env.maskAnswer(String.valueOf(e.getMessage())) + Curl.repeat());
                if (failure == null) {
                    failure = own;
                } else {
                    failure.addSuppressed(own);
                }
            } finally {
                // The test's own failure shows the request that failed, not the clean-up's.
                Curl.restore(before);
            }
        }
        if (failure != null) {
            throw failure;
        }
    }
}
