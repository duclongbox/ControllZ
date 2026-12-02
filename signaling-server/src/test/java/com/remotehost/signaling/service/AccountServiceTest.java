package com.remotehost.signaling.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.remotehost.signaling.auth.IdTokenVerifier;
import com.remotehost.signaling.domain.Device;
import com.remotehost.signaling.domain.DeviceType;
import com.remotehost.signaling.domain.User;
import com.remotehost.signaling.repository.memory.InMemoryDeviceRepository;
import com.remotehost.signaling.repository.memory.InMemoryPairingRepository;
import com.remotehost.signaling.repository.memory.InMemoryUserRepository;
import com.remotehost.signaling.support.TestIdTokens;

class AccountServiceTest {

    private InMemoryDeviceRepository devices;
    private InMemoryUserRepository users;
    private DeviceService deviceService;
    private PairingService pairingService;
    private AccountService accounts;
    private final List<String> audit = new ArrayList<>();

    @BeforeEach
    void setUp() {
        Clock clock = Clock.systemUTC(); // ID tokens are checked against real time
        devices = new InMemoryDeviceRepository();
        users = new InMemoryUserRepository();
        deviceService = new DeviceService(devices, new CredentialHasher(), clock);
        pairingService = new PairingService(
                new InMemoryPairingRepository(), devices, new PairingCodeStore(clock), clock);
        accounts = new AccountService(users, devices, pairingService, TestIdTokens.verifier(),
                (kind, userId, deviceId, ip) -> audit.add(kind), clock);
    }

    private Device enrol(DeviceType type) {
        return deviceService.register(type, type + " device").device();
    }

    private User signIn(Device device, String subject) throws Exception {
        String nonce = accounts.issueNonce(device.id()).token();
        return accounts.signInWithGoogle(devices.findById(device.id()).orElseThrow(),
                TestIdTokens.token(subject, nonce), "203.0.113.1");
    }

    // ------------------------------------------------------------------ sign-in

    @Test
    void firstSignInCreatesTheAccountAndBindsTheDevice() throws Exception {
        Device phone = enrol(DeviceType.PHONE);

        User user = signIn(phone, "alice");

        assertThat(user.displayName()).isEqualTo("User alice");
        assertThat(user.email()).isEqualTo("alice@example.com");
        assertThat(devices.findById(phone.id()).orElseThrow().userId()).isEqualTo(user.id());
        assertThat(audit).containsExactly("signIn");
    }

    @Test
    void theSameGoogleAccountOnAnotherDeviceJoinsTheSameAccount() throws Exception {
        User first = signIn(enrol(DeviceType.PHONE), "alice");
        User second = signIn(enrol(DeviceType.PHONE), "alice");

        assertThat(second.id()).isEqualTo(first.id());
    }

    @Test
    void aNonceCanOnlyBeUsedOnce() throws Exception {
        Device phone = enrol(DeviceType.PHONE);
        String nonce = accounts.issueNonce(phone.id()).token();
        String token = TestIdTokens.token("alice", nonce);
        accounts.signInWithGoogle(phone, token, null);

        assertThatThrownBy(() -> accounts.signInWithGoogle(phone, token, null))
                .isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void aTokenCarryingAnotherDevicesNonceIsRefused() {
        Device victim = enrol(DeviceType.PHONE);
        Device attacker = enrol(DeviceType.PHONE);
        String victimsNonce = accounts.issueNonce(victim.id()).token();
        String token = TestIdTokens.token("alice", victimsNonce);

        assertThatThrownBy(() -> accounts.signInWithGoogle(attacker, token, null))
                .isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
        assertThat(devices.findById(attacker.id()).orElseThrow().userId()).isNull();
    }

    @Test
    void aNonceThisServerNeverIssuedIsRefused() {
        Device phone = enrol(DeviceType.PHONE);

        assertThatThrownBy(() -> accounts.signInWithGoogle(phone, TestIdTokens.token("alice", "made-up"), null))
                .isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void aDisabledAccountCannotSignIn() throws Exception {
        User user = signIn(enrol(DeviceType.PHONE), "alice");
        users.save(new User(user.id(), user.displayName(), user.email(), user.createdAt(), user.createdAt()));

        assertThatThrownBy(() -> signIn(enrol(DeviceType.PHONE), "alice"))
                .isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    // ------------------------------------------------------------------ desktop linking

    @Test
    void approvingALinkRequestAddsTheDesktopToTheApproversAccount() throws Exception {
        User user = signIn(enrol(DeviceType.PHONE), "alice");
        Device desktop = enrol(DeviceType.DESKTOP);
        String token = accounts.createLinkRequest(desktop).token();

        assertThat(accounts.lookupLinkRequest(token).desktop().id()).isEqualTo(desktop.id());
        Device linked = accounts.approveLinkRequest(token, user, null);

        assertThat(linked.userId()).isEqualTo(user.id());
        assertThat(devices.findById(desktop.id()).orElseThrow().userId()).isEqualTo(user.id());
        assertThat(audit).endsWith("deviceLinked");
    }

    @Test
    void aLinkRequestIsSingleUse() throws Exception {
        User user = signIn(enrol(DeviceType.PHONE), "alice");
        String token = accounts.createLinkRequest(enrol(DeviceType.DESKTOP)).token();
        accounts.approveLinkRequest(token, user, null);

        assertThatThrownBy(() -> accounts.approveLinkRequest(token, user, null))
                .isInstanceOf(AccountService.InvalidLinkRequestException.class);
        assertThatThrownBy(() -> accounts.lookupLinkRequest(token))
                .isInstanceOf(AccountService.InvalidLinkRequestException.class);
    }

    @Test
    void aNewLinkRequestReplacesTheDesktopsOldOne() {
        Device desktop = enrol(DeviceType.DESKTOP);
        String old = accounts.createLinkRequest(desktop).token();
        String fresh = accounts.createLinkRequest(desktop).token();

        assertThatThrownBy(() -> accounts.lookupLinkRequest(old))
                .isInstanceOf(AccountService.InvalidLinkRequestException.class);
        assertThat(accounts.lookupLinkRequest(fresh).desktop().id()).isEqualTo(desktop.id());
    }

    @Test
    void goingOfflineDropsTheLinkRequest() {
        Device desktop = enrol(DeviceType.DESKTOP);
        String token = accounts.createLinkRequest(desktop).token();

        accounts.onDesktopDisconnected(desktop.id());

        assertThatThrownBy(() -> accounts.lookupLinkRequest(token))
                .isInstanceOf(AccountService.InvalidLinkRequestException.class);
    }

    @Test
    void onlyADesktopCanAskToBeLinked() {
        Device phone = enrol(DeviceType.PHONE);

        assertThatThrownBy(() -> accounts.createLinkRequest(phone)).isInstanceOf(IllegalArgumentException.class);
    }

    // ------------------------------------------------------------------ devices and access

    @Test
    void sameAccountMayConnectWithoutAPairing() throws Exception {
        Device phone = enrol(DeviceType.PHONE);
        User user = signIn(phone, "alice");
        Device desktop = enrol(DeviceType.DESKTOP);
        accounts.approveLinkRequest(accounts.createLinkRequest(desktop).token(), user, null);

        assertThat(accounts.mayConnect(phone.id(), desktop.id())).isTrue();
    }

    @Test
    void anotherAccountOrNoAccountMayNot() throws Exception {
        Device alicesPhone = enrol(DeviceType.PHONE);
        User alice = signIn(alicesPhone, "alice");
        Device desktop = enrol(DeviceType.DESKTOP);
        accounts.approveLinkRequest(accounts.createLinkRequest(desktop).token(), alice, null);
        Device bobsPhone = enrol(DeviceType.PHONE);
        signIn(bobsPhone, "bob");
        Device signedOutPhone = enrol(DeviceType.PHONE);

        assertThat(accounts.mayConnect(bobsPhone.id(), desktop.id())).isFalse();
        assertThat(accounts.mayConnect(signedOutPhone.id(), desktop.id())).isFalse();
        assertThat(accounts.mayConnect(UUID.randomUUID(), desktop.id())).isFalse();
    }

    @Test
    void twoSignedOutDevicesAreNotTheSameAccount() {
        assertThat(accounts.mayConnect(enrol(DeviceType.PHONE).id(), enrol(DeviceType.DESKTOP).id())).isFalse();
    }

    @Test
    void aPairingStillGrantsAccessAcrossAccounts() {
        Device phone = enrol(DeviceType.PHONE);
        Device desktop = enrol(DeviceType.DESKTOP);
        pairingService.redeemCode(pairingService.issueCode(desktop).code(), phone);

        assertThat(accounts.mayConnect(phone.id(), desktop.id())).isTrue();
    }

    @Test
    void listsAndRemovesOnlyTheAccountsOwnDevices() throws Exception {
        Device phone = enrol(DeviceType.PHONE);
        User alice = signIn(phone, "alice");
        Device desktop = enrol(DeviceType.DESKTOP);
        accounts.approveLinkRequest(accounts.createLinkRequest(desktop).token(), alice, null);
        Device bobsPhone = enrol(DeviceType.PHONE);
        User bob = signIn(bobsPhone, "bob");

        assertThat(accounts.devicesOf(alice)).extracting(Device::id).containsExactly(phone.id(), desktop.id());

        assertThat(accounts.removeDevice(bob, desktop.id(), null)).as("someone else's device").isFalse();
        assertThat(accounts.removeDevice(alice, UUID.randomUUID(), null)).as("no such device").isFalse();
        assertThat(devices.findById(desktop.id())).isPresent();

        assertThat(accounts.removeDevice(alice, desktop.id(), null)).isTrue();
        assertThat(devices.findById(desktop.id())).isEmpty();
        assertThat(accounts.devicesOf(alice)).extracting(Device::id).containsExactly(phone.id());
        assertThat(accounts.devicesOf(bob)).extracting(Device::id).containsExactly(bobsPhone.id());
    }
}
