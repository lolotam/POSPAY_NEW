import { allocateInvoiceDiscount } from '../invoice-discount';
import * as engine from '../index';

const line = (lineId: string, netMinor: bigint) => ({ lineId, netMinor });

describe('allocateInvoiceDiscount', () => {
  it('allocates the discount in proportion to the net of the lines', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(3000)), line('b', BigInt(1000))],
      BigInt(400),
    );
    expect(allocation.get('a')).toBe(BigInt(300));
    expect(allocation.get('b')).toBe(BigInt(100));
  });

  it('sums the allocated amounts to the invoice discount exactly', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(1000)), line('c', BigInt(1000))],
      BigInt(10),
    );
    expect([...allocation.values()].reduce((sum, value) => sum + value, BigInt(0))).toBe(
      BigInt(10),
    );
  });

  it('gives the leftover minor units to the largest remainder', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(2000))],
      BigInt(10),
    );
    expect(allocation.get('a')).toBe(BigInt(3));
    expect(allocation.get('b')).toBe(BigInt(7));
  });

  it('breaks a tie on the remainder by the input order', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(1000)), line('c', BigInt(1000))],
      BigInt(10),
    );
    expect(allocation.get('a')).toBe(BigInt(4));
    expect(allocation.get('b')).toBe(BigInt(3));
    expect(allocation.get('c')).toBe(BigInt(3));
  });

  it('gives a zero net line nothing', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(0))],
      BigInt(100),
    );
    expect(allocation.get('a')).toBe(BigInt(100));
    expect(allocation.get('b')).toBe(BigInt(0));
  });

  it('gives a negative net line nothing', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(-500))],
      BigInt(100),
    );
    expect(allocation.get('a')).toBe(BigInt(100));
    expect(allocation.get('b')).toBe(BigInt(0));
  });

  it('keeps the total net free of the negative lines', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(-500))],
      BigInt(250),
    );
    expect(allocation.get('a')).toBe(BigInt(250));
    expect(allocation.get('b')).toBe(BigInt(0));
  });

  it('rejects a discount above the total net of the lines', () => {
    expect(() =>
      allocateInvoiceDiscount(
        [line('a', BigInt(1000)), line('b', BigInt(1000))],
        BigInt(2001),
      ),
    ).toThrow(RangeError);
  });

  it('rejects a discount above a total net of zero', () => {
    expect(() =>
      allocateInvoiceDiscount([line('a', BigInt(0))], BigInt(1)),
    ).toThrow(RangeError);
  });

  it('rejects a negative discount', () => {
    expect(() =>
      allocateInvoiceDiscount([line('a', BigInt(1000))], BigInt(-1)),
    ).toThrow(RangeError);
  });

  it('allocates nothing for a zero discount', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(1000))],
      BigInt(0),
    );
    expect(allocation.get('a')).toBe(BigInt(0));
    expect(allocation.get('b')).toBe(BigInt(0));
  });

  it('gives every line its own net when the discount equals the total net', () => {
    const allocation = allocateInvoiceDiscount(
      [line('a', BigInt(1000)), line('b', BigInt(2000))],
      BigInt(3000),
    );
    expect(allocation.get('a')).toBe(BigInt(1000));
    expect(allocation.get('b')).toBe(BigInt(2000));
  });

  it('returns an empty allocation for an empty invoice with a zero discount', () => {
    expect(allocateInvoiceDiscount([], BigInt(0)).size).toBe(0);
  });

  it('does not change the input lines', () => {
    const lines = [line('a', BigInt(1000)), line('b', BigInt(1000))];
    const snapshot = lines.map((entry) => entry.netMinor);
    allocateInvoiceDiscount(lines, BigInt(1));
    expect(lines.map((entry) => entry.netMinor)).toEqual(snapshot);
  });

  it('is exported by the engine index', () => {
    expect(typeof engine.allocateInvoiceDiscount).toBe('function');
  });
});
