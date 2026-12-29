package support;

import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SpecVersion;
import com.networknt.schema.ValidationMessage;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/** Checks the whole shape of an answer against a JSON Schema file in src/test/resources. */
public final class Schema {
    private Schema() {
    }

    public static void check(String file, String body) {
        JsonSchema schema;
        try (InputStream in = Schema.class.getResourceAsStream(file)) {
            schema = JsonSchemaFactory.getInstance(SpecVersion.VersionFlag.V7).getSchema(in);
        } catch (java.io.IOException e) {
            throw new IllegalStateException("Could not read " + file, e);
        }
        List<String> problems = new ArrayList<>();
        for (ValidationMessage problem : schema.validate(Json.parse(body))) {
            problems.add(problem.getMessage());
        }
        if (!problems.isEmpty()) {
            throw new AssertionError(Env.mask("The answer doesn't match " + file + ":\n" + String.join("\n", problems)));
        }
    }
}
