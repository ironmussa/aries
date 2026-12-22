#if UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine.Networking;

namespace Aries.Unity
{
    /// <summary>
    /// <see cref="IHttpTransport"/> backed by <see cref="UnityWebRequest"/>.
    /// Compatible with Android, iOS, Desktop, Consoles, and WebGL.
    /// </summary>
    public sealed class UnityWebRequestTransport : IHttpTransport
    {
        private readonly int _timeoutSeconds;

        public UnityWebRequestTransport(int timeoutSeconds = 15)
        {
            _timeoutSeconds = timeoutSeconds;
        }

        public Task<HttpResponseData> SendAsync(HttpRequestData request)
        {
            var tcs = new TaskCompletionSource<HttpResponseData>();

            var webRequest = new UnityWebRequest(request.Url, request.Method)
            {
                uploadHandler = new UploadHandlerRaw(request.Body ?? Array.Empty<byte>()),
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = _timeoutSeconds
            };

            if (request.Headers != null)
            {
                foreach (var kv in request.Headers)
                {
                    webRequest.SetRequestHeader(kv.Key, kv.Value);
                }
            }

            var op = webRequest.SendWebRequest();
            op.completed += _ =>
            {
                try
                {
                    if (webRequest.result == UnityWebRequest.Result.ConnectionError)
                    {
                        tcs.TrySetException(new Exception(webRequest.error ?? "Connection error"));
                    }
                    else
                    {
                        var headers = webRequest.GetResponseHeaders() ??
                                      new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                        tcs.TrySetResult(new HttpResponseData
                        {
                            StatusCode = (int)webRequest.responseCode,
                            Headers = new Dictionary<string, string>(headers, StringComparer.OrdinalIgnoreCase),
                            Body = webRequest.downloadHandler != null ? webRequest.downloadHandler.text : string.Empty
                        });
                    }
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
                finally
                {
                    webRequest.Dispose();
                }
            };

            return tcs.Task;
        }
    }
}
#endif
