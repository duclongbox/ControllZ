package com.remotehost.signaling.auth;

/** Checks an identity provider's ID token and says who it is for. */
public interface IdTokenVerifier {

    /** Thrown for any token that must not be accepted. Callers cannot tell the reasons apart. */
    class InvalidIdTokenException extends Exception {
        public InvalidIdTokenException(String message, Throwable cause) {
            super(message, cause);
        }
    }

    /** Thrown when sign-in has not been configured on this server (no client id). */
    class SignInUnavailableException extends Exception {
        public SignInUnavailableException() {
            super("Google sign-in is not configured on this server");
        }
    }

    VerifiedIdentity verify(String idToken) throws InvalidIdTokenException, SignInUnavailableException;
}
