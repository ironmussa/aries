using System;
using System.Security.Cryptography;

namespace Aries
{
    /// <summary>
    /// Generates UUID version 7 identifiers (RFC 9562): 48-bit Unix epoch milliseconds
    /// followed by random bits with version 7 and RFC 9562 variant set.
    /// </summary>
    public static class UuidV7
    {
        private static readonly char[] HexChars = "0123456789abcdef".ToCharArray();

        public static string Generate(long nowMs, Action<byte[]> fillRandom = null)
        {
            var bytes = new byte[16];
            if (fillRandom != null)
            {
                fillRandom(bytes);
            }
            else
            {
                FillCryptoRandom(bytes);
            }

            long ms = nowMs;
            for (int i = 5; i >= 0; i--)
            {
                bytes[i] = (byte)(ms & 0xFF);
                ms >>= 8;
            }

            bytes[6] = (byte)(0x70 | (bytes[6] & 0x0F)); // version 7
            bytes[8] = (byte)(0x80 | (bytes[8] & 0x3F)); // RFC 9562 variant

            var chars = new char[36];
            int c = 0;
            for (int i = 0; i < 16; i++)
            {
                if (i == 4 || i == 6 || i == 8 || i == 10)
                {
                    chars[c++] = '-';
                }
                byte b = bytes[i];
                chars[c++] = HexChars[b >> 4];
                chars[c++] = HexChars[b & 0x0F];
            }

            return new string(chars);
        }

        private static void FillCryptoRandom(byte[] bytes)
        {
            using (var rng = RandomNumberGenerator.Create())
            {
                rng.GetBytes(bytes);
            }
        }
    }
}
