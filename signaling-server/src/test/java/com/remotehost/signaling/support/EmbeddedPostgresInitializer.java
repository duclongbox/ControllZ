package com.remotehost.signaling.support;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Map;

import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;

/**
 * Points every Spring test context at one real, in-process Postgres.
 *
 * <p>
 * Registered in {@code META-INF/spring.factories}, so no test has to opt in. The server is started
 * once per JVM and shared: Flyway migrates it on the first context and finds nothing to do after
 * that. Tests therefore must not assume an empty database — every test makes its own devices with
 * fresh UUIDs, and none count rows globally.
 */
public class EmbeddedPostgresInitializer
        implements
            ApplicationContextInitializer<ConfigurableApplicationContext> {

    private static EmbeddedPostgres postgres;

    private static synchronized EmbeddedPostgres postgres() {
        if (postgres == null) {
            try {
                postgres = EmbeddedPostgres.start();
            } catch (IOException e) {
                throw new UncheckedIOException("Could not start embedded Postgres", e);
            }
            Runtime.getRuntime().addShutdownHook(new Thread(() -> {
                try {
                    postgres.close();
                } catch (IOException ignored) {
                    // The JVM is exiting; the temp directory goes with it.
                }
            }));
        }
        return postgres;
    }

    @Override
    public void initialize(ConfigurableApplicationContext context) {
        EmbeddedPostgres pg = postgres();
        context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("embeddedPostgres",
                Map.of(
                        "spring.datasource.url", pg.getJdbcUrl("postgres", "postgres"),
                        "spring.datasource.username", "postgres",
                        "spring.datasource.password", "postgres")));
    }
}
