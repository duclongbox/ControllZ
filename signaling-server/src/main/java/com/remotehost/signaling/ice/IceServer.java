package com.remotehost.signaling.ice;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * One entry of a session's ICE server list, in the shape of the browser's {@code RTCIceServer}.
 *
 * @param urls
 *            {@code stun:}, {@code turn:} or {@code turns:} URLs
 * @param username
 *            TURN only; null for a STUN entry
 * @param credential
 *            TURN only; short-lived, and never logged
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record IceServer(List<String> urls, String username, String credential) {

    /** The credential is a secret, so it stays out of anything that prints this. */
    @Override
    public String toString() {
        return "IceServer[urls=" + urls + (credential == null ? "" : ", credential=<redacted>") + "]";
    }
}
