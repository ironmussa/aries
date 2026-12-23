using System;
using System.IO;

namespace Aries
{
    /// <summary>Moves the SDK's files to another directory without ever losing the install's identity.</summary>
    public static class StorageMigration
    {
        // state.json last: it holds the install id and marks the move as complete.
        private static readonly string[] Files = { "queue.jsonl", "state.json" };

        /// <summary>
        /// Moves the files in <paramref name="from"/> to <paramref name="to"/> and returns the directory to
        /// use: <paramref name="to"/>, or <paramref name="from"/> when they could not be copied. Safe to run on
        /// every launch and after being interrupted at any point.
        /// </summary>
        public static string Move(string from, string to)
        {
            if (string.Equals(Path.GetFullPath(from), Path.GetFullPath(to), StringComparison.Ordinal)) return to;
            try
            {
                Directory.CreateDirectory(to);
                if (!File.Exists(Path.Combine(to, "state.json")))
                {
                    foreach (string name in Files)
                    {
                        string source = Path.Combine(from, name);
                        if (!File.Exists(source)) continue;
                        string target = Path.Combine(to, name);
                        string partial = target + ".moving";
                        File.Copy(source, partial, true);
                        if (File.Exists(target)) File.Delete(target);
                        File.Move(partial, target);
                    }
                }
            }
            catch (Exception)
            {
                return from;
            }

            foreach (string name in Files)
            {
                // Every file is already in the new directory: a copy left behind is retried next launch.
                try
                {
                    File.Delete(Path.Combine(from, name));
                    File.Delete(Path.Combine(from, name + ".tmp"));
                }
                catch (Exception)
                {
                }
            }
            return to;
        }
    }
}
