package com.remotehost.signaling.auth;

/**
 * What a verified ID token says about who signed in.
 *
 * @param provider
 *            the {@code identity_provider} enum value, e.g. {@code "google"}
 * @param subject
 *            the provider's stable user id ({@code sub}); the only thing accounts are keyed on
 * @param email
 *            display only, may be null
 * @param name
 *            display only, may be null
 * @param nonce
 *            the {@code nonce} claim, which the caller must check it issued
 */
public record VerifiedIdentity(String provider, String subject, String email, String name, String nonce) {
}
