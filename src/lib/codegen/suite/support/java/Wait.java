package support;

import java.util.concurrent.Callable;
import java.util.function.Predicate;

/** Repeats a request until its answer is the one waited for. */
public final class Wait {
    private Wait() {
    }

    public static <T> T until(String what, int upToSeconds, int everySeconds, Callable<T> request, Predicate<T> done)
            throws Exception {
        long end = System.nanoTime() + upToSeconds * 1_000_000_000L;
        while (true) {
            T answer = request.call();
            if (done.test(answer)) {
                return answer;
            }
            if (System.nanoTime() + everySeconds * 1_000_000_000L > end) {
                throw new AssertionError("Waited " + upToSeconds + " s for " + Env.mask(what));
            }
            Thread.sleep(everySeconds * 1000L);
        }
    }
}
