#if UNITY_5_3_OR_NEWER
using System.Globalization;
using System.Text.RegularExpressions;
using UnityEngine;

namespace Aries.Unity
{
    /// <summary>
    /// Detects <see cref="DeviceInfo"/> from Unity's <see cref="Application"/> and <see cref="SystemInfo"/>.
    /// </summary>
    public static class UnityDeviceDetector
    {
        private static readonly Regex LocaleRegex =
            new Regex(@"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$", RegexOptions.Compiled);

        public static DeviceInfo Detect()
        {
            string platform;
            string platformDetail = null;
            string runtime = RuntimeType.Native;

            switch (Application.platform)
            {
                case RuntimePlatform.Android:
                    platform = Platform.Android;
                    break;
                case RuntimePlatform.IPhonePlayer:
                    platform = Platform.Ios;
                    break;
                case RuntimePlatform.WebGLPlayer:
                    platform = Platform.Web;
                    runtime = RuntimeType.Browser;
                    break;
                case RuntimePlatform.WindowsPlayer:
                case RuntimePlatform.WindowsEditor:
                    platform = Platform.Windows;
                    break;
                case RuntimePlatform.OSXPlayer:
                case RuntimePlatform.OSXEditor:
                    platform = Platform.MacOs;
                    break;
                case RuntimePlatform.LinuxPlayer:
                case RuntimePlatform.LinuxEditor:
                    platform = Platform.Linux;
                    break;
                case RuntimePlatform.PS4:
                case RuntimePlatform.PS5:
                case RuntimePlatform.XboxOne:
                case RuntimePlatform.GameCoreXboxOne:
                case RuntimePlatform.GameCoreXboxSeries:
                case RuntimePlatform.Switch:
                    platform = Platform.Console;
                    break;
                default:
                    platform = Platform.Other;
                    platformDetail = Application.platform.ToString();
                    break;
            }

            var info = new DeviceInfo
            {
                Platform = platform,
                PlatformDetail = platformDetail,
                Runtime = runtime
            };

            string os = SystemInfo.operatingSystem;
            if (!string.IsNullOrEmpty(os))
            {
                info.OsVersion = os.Length > 64 ? os.Substring(0, 64) : os;
            }

            string model = SystemInfo.deviceModel;
            if (!string.IsNullOrEmpty(model) && model != SystemInfo.unsupportedIdentifier)
            {
                info.Model = model.Length > 128 ? model.Substring(0, 128) : model;
            }

            string locale = CultureInfo.CurrentCulture?.Name;
            if (!string.IsNullOrEmpty(locale) && LocaleRegex.IsMatch(locale))
            {
                info.Locale = locale;
            }

            return info;
        }
    }
}
#endif
