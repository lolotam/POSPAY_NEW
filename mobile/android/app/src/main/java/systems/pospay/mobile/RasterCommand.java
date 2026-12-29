package systems.pospay.mobile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;

/**
 * ESC/POS raster framing (037-G T045): the native command stream for one
 * server-prepared 1-bit monochrome image (black = 1, MSB first, rows packed
 * at the certified 384 or 576 dot width). The bytes are built here alone —
 * the page never supplies or alters printer commands.
 */
final class RasterCommand {
    private RasterCommand() {}

    /** ESC @, GS v 0 (normal mode) with the bounded image, feed and partial cut. */
    static byte[] of(byte[] raster, int width, int height) throws IOException {
        int bytes = raster.length;
        ByteArrayOutputStream out = new ByteArrayOutputStream(bytes + 16);
        out.write(0x1B);
        out.write(0x40);
        out.write(0x1D);
        out.write(0x76);
        out.write(0x30);
        out.write(0x00);
        int rowBytes = width / 8;
        out.write(rowBytes & 0xFF);
        out.write((rowBytes >> 8) & 0xFF);
        out.write(height & 0xFF);
        out.write((height >> 8) & 0xFF);
        out.write(raster, 0, bytes);
        for (int i = 0; i < 3; i++) out.write(0x0A);
        out.write(0x1D);
        out.write(0x56);
        out.write(0x42);
        out.write(0x00);
        return out.toByteArray();
    }
}
