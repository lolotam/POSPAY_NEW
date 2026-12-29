package systems.pospay.mobile;

import java.util.regex.Pattern;

/**
 * Registered print targets (037-G T045): only server-issued targetRef values
 * of the approved shapes are accepted — `lan:` followed by a private numeric
 * IPv4 address and port, or `bt:` followed by the paired device name. No
 * arbitrary host, URL or page-defined target ever reaches a socket.
 */
final class PrintTarget {
    private static final Pattern IPV4 = Pattern.compile(
        "(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3}):(\\d{1,5})"
    );
    private static final int MAX_NAME = 200;

    final byte[] address;
    final int port;
    final String deviceName;

    private PrintTarget(byte[] address, int port, String deviceName) {
        this.address = address;
        this.port = port;
        this.deviceName = deviceName;
    }

    static PrintTarget parse(String targetRef) {
        if (targetRef == null || targetRef.length() > MAX_NAME + 3) return null;
        if (targetRef.startsWith("lan:")) return lan(targetRef.substring(4));
        if (targetRef.startsWith("bt:")) return bluetooth(targetRef.substring(3));
        return null;
    }

    private static PrintTarget lan(String rest) {
        java.util.regex.Matcher match = IPV4.matcher(rest);
        if (!match.matches()) return null;
        byte[] address = new byte[4];
        for (int i = 0; i < 4; i++) {
            int octet = Integer.parseInt(match.group(i + 1));
            if (octet > 255) return null;
            address[i] = (byte) octet;
        }
        if (!privateAddress(address)) return null;
        int port = Integer.parseInt(match.group(5));
        if (port < 1 || port > 65535) return null;
        return new PrintTarget(address, port, null);
    }

    private static boolean privateAddress(byte[] address) {
        int first = address[0] & 0xFF;
        int second = address[1] & 0xFF;
        if (first == 10) return true;                     // 10.0.0.0/8
        if (first == 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12
        if (first == 192 && second == 168) return true;   // 192.168.0.0/16
        return false;
    }

    private static PrintTarget bluetooth(String name) {
        if (name.isEmpty() || name.length() > 100
            || name.chars().anyMatch(Character::isISOControl)) return null;
        return new PrintTarget(null, 0, name);
    }
}
