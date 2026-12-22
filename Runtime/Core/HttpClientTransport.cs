using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading.Tasks;

namespace Aries
{
    /// <summary>
    /// Standard .NET HttpClient transport. Used in standalone .NET environments and tests;
    /// inside Unity, <see cref="UnityWebRequestTransport"/> is preferred for WebGL compatibility.
    /// </summary>
    public sealed class HttpClientTransport : IHttpTransport, IDisposable
    {
        private readonly HttpClient _client;
        private readonly bool _ownsClient;

        public HttpClientTransport(HttpClient client = null)
        {
            if (client != null)
            {
                _client = client;
                _ownsClient = false;
            }
            else
            {
                _client = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
                _ownsClient = true;
            }
        }

        public async Task<HttpResponseData> SendAsync(HttpRequestData request)
        {
            using (var msg = new HttpRequestMessage(new HttpMethod(request.Method), request.Url))
            {
                var content = new ByteArrayContent(request.Body ?? Array.Empty<byte>());
                foreach (var kv in request.Headers)
                {
                    if (string.Equals(kv.Key, "Content-Type", StringComparison.OrdinalIgnoreCase))
                    {
                        content.Headers.ContentType = MediaTypeHeaderValue.Parse(kv.Value);
                    }
                    else if (string.Equals(kv.Key, "Content-Encoding", StringComparison.OrdinalIgnoreCase))
                    {
                        content.Headers.ContentEncoding.Add(kv.Value);
                    }
                    else
                    {
                        msg.Headers.TryAddWithoutValidation(kv.Key, kv.Value);
                    }
                }
                msg.Content = content;

                using (var res = await _client.SendAsync(msg).ConfigureAwait(false))
                {
                    var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var h in res.Headers)
                    {
                        headers[h.Key] = string.Join(", ", h.Value);
                    }
                    if (res.Content != null)
                    {
                        foreach (var h in res.Content.Headers)
                        {
                            headers[h.Key] = string.Join(", ", h.Value);
                        }
                    }

                    string body = res.Content != null
                        ? await res.Content.ReadAsStringAsync().ConfigureAwait(false)
                        : string.Empty;

                    return new HttpResponseData
                    {
                        StatusCode = (int)res.StatusCode,
                        Headers = headers,
                        Body = body
                    };
                }
            }
        }

        public void Dispose()
        {
            if (_ownsClient)
            {
                _client.Dispose();
            }
        }
    }
}
