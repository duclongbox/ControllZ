package com.remotehost.signaling.ice;

import java.util.List;

/**
 * Issues the ICE servers a new session's two peers are told to use — in practice, the TURN relay
 * and its short-lived credentials.
 * <p>
 * The relay only ever carries the peers' encrypted DTLS-SRTP packets, and it is a third party's
 * server: nothing here routes media through the signaling server (CLAUDE.md).
 */
public interface IceServerProvider {

    /**
     * @return the list for one session, or null when no relay is configured or the relay provider
     *         could not be reached. Null is not an error: the peers fall back to their built-in STUN
     *         servers and the session is direct-only, exactly as before relays existed.
     */
    List<IceServer> issue();
}
