using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace Aries
{
    /// <summary>
    /// Minimal, zero-dependency RFC 8259 JSON parser and serializer.
    /// Avoids reflection so it works reliably on Unity IL2CPP and WebGL.
    /// </summary>
    public static class MiniJson
    {
        public static object Deserialize(string json)
        {
            if (string.IsNullOrEmpty(json))
            {
                return null;
            }
            var parser = new Parser(json);
            return parser.ParseValue();
        }

        public static string Serialize(object obj)
        {
            var sb = new StringBuilder(256);
            SerializeValue(obj, sb);
            return sb.ToString();
        }

        private static void SerializeValue(object value, StringBuilder sb)
        {
            if (value == null)
            {
                sb.Append("null");
                return;
            }

            if (value is string s)
            {
                SerializeString(s, sb);
                return;
            }

            if (value is bool b)
            {
                sb.Append(b ? "true" : "false");
                return;
            }

            if (value is IDictionary dict)
            {
                sb.Append('{');
                bool first = true;
                foreach (DictionaryEntry entry in dict)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    SerializeString(entry.Key.ToString(), sb);
                    sb.Append(':');
                    SerializeValue(entry.Value, sb);
                }
                sb.Append('}');
                return;
            }

            if (value is IList list)
            {
                sb.Append('[');
                for (int i = 0; i < list.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    SerializeValue(list[i], sb);
                }
                sb.Append(']');
                return;
            }

            if (value is int i32)
            {
                sb.Append(i32.ToString(CultureInfo.InvariantCulture));
                return;
            }

            if (value is long i64)
            {
                sb.Append(i64.ToString(CultureInfo.InvariantCulture));
                return;
            }

            if (value is uint u32)
            {
                sb.Append(u32.ToString(CultureInfo.InvariantCulture));
                return;
            }

            if (value is ulong u64)
            {
                sb.Append(u64.ToString(CultureInfo.InvariantCulture));
                return;
            }

            if (value is short i16)
            {
                sb.Append(i16.ToString(CultureInfo.InvariantCulture));
                return;
            }

            if (value is byte u8)
            {
                sb.Append(u8.ToString(CultureInfo.InvariantCulture));
                return;
            }

            if (value is double d)
            {
                if (double.IsNaN(d) || double.IsInfinity(d))
                {
                    sb.Append("null");
                }
                else
                {
                    sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
                }
                return;
            }

            if (value is float f)
            {
                if (float.IsNaN(f) || float.IsInfinity(f))
                {
                    sb.Append("null");
                }
                else
                {
                    sb.Append(f.ToString("R", CultureInfo.InvariantCulture));
                }
                return;
            }

            if (value is decimal dec)
            {
                sb.Append(dec.ToString(CultureInfo.InvariantCulture));
                return;
            }

            if (value is IEnumerable enumerable)
            {
                sb.Append('[');
                bool first = true;
                foreach (var item in enumerable)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    SerializeValue(item, sb);
                }
                sb.Append(']');
                return;
            }

            SerializeString(value.ToString(), sb);
        }

        private static void SerializeString(string str, StringBuilder sb)
        {
            sb.Append('"');
            for (int i = 0; i < str.Length; i++)
            {
                char c = str[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                        {
                            sb.Append("\\u");
                            sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            sb.Append('"');
        }

        private sealed class Parser
        {
            private readonly string _json;
            private int _pos;

            public Parser(string json)
            {
                _json = json;
            }

            public object ParseValue()
            {
                SkipWhitespace();
                if (_pos >= _json.Length) return null;

                char c = _json[_pos];
                switch (c)
                {
                    case '{': return ParseObject();
                    case '[': return ParseArray();
                    case '"': return ParseString();
                    case 't': return ParseLiteral("true", true);
                    case 'f': return ParseLiteral("false", false);
                    case 'n': return ParseLiteral("null", null);
                    default:
                        if (c == '-' || (c >= '0' && c <= '9'))
                        {
                            return ParseNumber();
                        }
                        throw new FormatException($"Unexpected character '{c}' at position {_pos}.");
                }
            }

            private Dictionary<string, object> ParseObject()
            {
                var obj = new Dictionary<string, object>(StringComparer.Ordinal);
                _pos++; // '{'
                SkipWhitespace();
                if (_pos < _json.Length && _json[_pos] == '}')
                {
                    _pos++;
                    return obj;
                }

                while (_pos < _json.Length)
                {
                    SkipWhitespace();
                    if (_pos >= _json.Length || _json[_pos] != '"')
                    {
                        throw new FormatException($"Expected string key at position {_pos}.");
                    }
                    string key = ParseString();
                    SkipWhitespace();
                    if (_pos >= _json.Length || _json[_pos] != ':')
                    {
                        throw new FormatException($"Expected ':' at position {_pos}.");
                    }
                    _pos++;
                    obj[key] = ParseValue();
                    SkipWhitespace();
                    if (_pos < _json.Length && _json[_pos] == ',')
                    {
                        _pos++;
                        continue;
                    }
                    if (_pos < _json.Length && _json[_pos] == '}')
                    {
                        _pos++;
                        return obj;
                    }
                    throw new FormatException($"Expected ',' or '}}' at position {_pos}.");
                }

                throw new FormatException("Unterminated JSON object.");
            }

            private List<object> ParseArray()
            {
                var list = new List<object>();
                _pos++; // '['
                SkipWhitespace();
                if (_pos < _json.Length && _json[_pos] == ']')
                {
                    _pos++;
                    return list;
                }

                while (_pos < _json.Length)
                {
                    list.Add(ParseValue());
                    SkipWhitespace();
                    if (_pos < _json.Length && _json[_pos] == ',')
                    {
                        _pos++;
                        continue;
                    }
                    if (_pos < _json.Length && _json[_pos] == ']')
                    {
                        _pos++;
                        return list;
                    }
                    throw new FormatException($"Expected ',' or ']' at position {_pos}.");
                }

                throw new FormatException("Unterminated JSON array.");
            }

            private string ParseString()
            {
                _pos++; // '"'
                var sb = new StringBuilder();
                while (_pos < _json.Length)
                {
                    char c = _json[_pos++];
                    if (c == '"')
                    {
                        return sb.ToString();
                    }
                    if (c == '\\')
                    {
                        if (_pos >= _json.Length) throw new FormatException("Unterminated escape sequence.");
                        char esc = _json[_pos++];
                        switch (esc)
                        {
                            case '"': sb.Append('"'); break;
                            case '\\': sb.Append('\\'); break;
                            case '/': sb.Append('/'); break;
                            case 'b': sb.Append('\b'); break;
                            case 'f': sb.Append('\f'); break;
                            case 'n': sb.Append('\n'); break;
                            case 'r': sb.Append('\r'); break;
                            case 't': sb.Append('\t'); break;
                            case 'u':
                                if (_pos + 4 > _json.Length) throw new FormatException("Invalid unicode escape.");
                                string hex = _json.Substring(_pos, 4);
                                _pos += 4;
                                sb.Append((char)Convert.ToInt32(hex, 16));
                                break;
                            default:
                                throw new FormatException($"Invalid escape '\\{esc}'.");
                        }
                    }
                    else
                    {
                        sb.Append(c);
                    }
                }
                throw new FormatException("Unterminated JSON string.");
            }

            private object ParseNumber()
            {
                int start = _pos;
                bool isFloat = false;
                if (_json[_pos] == '-') _pos++;
                while (_pos < _json.Length && _json[_pos] >= '0' && _json[_pos] <= '9') _pos++;
                if (_pos < _json.Length && _json[_pos] == '.')
                {
                    isFloat = true;
                    _pos++;
                    while (_pos < _json.Length && _json[_pos] >= '0' && _json[_pos] <= '9') _pos++;
                }
                if (_pos < _json.Length && (_json[_pos] == 'e' || _json[_pos] == 'E'))
                {
                    isFloat = true;
                    _pos++;
                    if (_pos < _json.Length && (_json[_pos] == '+' || _json[_pos] == '-')) _pos++;
                    while (_pos < _json.Length && _json[_pos] >= '0' && _json[_pos] <= '9') _pos++;
                }

                string raw = _json.Substring(start, _pos - start);
                if (!isFloat && long.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out long l))
                {
                    return l;
                }
                if (double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out double d))
                {
                    return d;
                }
                throw new FormatException($"Invalid number '{raw}'.");
            }

            private object ParseLiteral(string literal, object value)
            {
                if (_pos + literal.Length <= _json.Length &&
                    string.CompareOrdinal(_json, _pos, literal, 0, literal.Length) == 0)
                {
                    _pos += literal.Length;
                    return value;
                }
                throw new FormatException($"Invalid literal at position {_pos}.");
            }

            private void SkipWhitespace()
            {
                while (_pos < _json.Length)
                {
                    char c = _json[_pos];
                    if (c == ' ' || c == '\t' || c == '\r' || c == '\n')
                    {
                        _pos++;
                    }
                    else
                    {
                        break;
                    }
                }
            }
        }
    }
}
