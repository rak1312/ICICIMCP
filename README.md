# ICICIDirect Breeze API — Node.js MCP Server

A complete Model Context Protocol (MCP) server that exposes all ICICIDirect Breeze API endpoints as Claude tools. Once configured, you can ask Claude things like:

- "What are my current portfolio positions?"
- "Get the option chain for NIFTY expiring this Thursday"
- "Show me the historical 5-minute chart for RELIND from yesterday"
- "What's the current LTP for HDFC Bank?"
- "Place a buy limit order for ITC at ₹420, qty 1"
- "What's my available fund balance?"

---

## Prerequisites

- Node.js 18+
- An ICICIDirect account with Breeze API access
- Registered app on the Breeze API portal (to get AppKey + SecretKey)

---

## Setup

### 1. Install dependencies

```bash
cd breeze-mcp-server
npm install
```

### 2. Get your credentials

**AppKey and SecretKey:**  
Register an app at the Breeze API portal. You'll receive an `AppKey` and `secret_key`.

**Session Key (API_Session):**  
Each trading day, you must log in to generate a fresh session key:

1. Visit: `https://api.icicidirect.com/apiuser/login?api_key=YOUR_APP_KEY`
2. Log in with your ICICIDirect credentials
3. After redirect, copy the `API_Session` value from the URL bar

> ⚠️ The session key is valid for the trading day. You'll need to regenerate it each day.

### 3. Set environment variables

```bash
export BREEZE_APP_KEY="your_app_key_here"
export BREEZE_SECRET_KEY="your_secret_key_here"
export BREEZE_SESSION_KEY="your_api_session_here"
```

Or create a `.env` file (not included by default — add `dotenv` if needed).

---

## Configure in Claude Desktop

Add this to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "icicidirect": {
      "command": "node",
      "args": ["/full/path/to/breeze-mcp-server/index.js"],
      "env": {
        "BREEZE_APP_KEY": "your_app_key_here",
        "BREEZE_SECRET_KEY": "your_secret_key_here",
        "BREEZE_SESSION_KEY": "your_api_session_here"
      }
    }
  }
}
```

Config file locations:
- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
- **Linux:** `~/.config/Claude/claude_desktop_config.json`

---

## Available Tools (22 total)

### Account & Authentication
| Tool | Description |
|------|-------------|
| `get_customer_details` | Verify credentials, get exchange status and user info |

### Portfolio
| Tool | Description |
|------|-------------|
| `get_demat_holdings` | Demat account holdings with ISIN and quantities |
| `get_portfolio_holdings` | Holdings with avg price, LTP, P&L |
| `get_portfolio_positions` | Current open intraday/FNO positions |

### Funds
| Tool | Description |
|------|-------------|
| `get_funds` | Bank balance, allocated and unallocated funds |
| `set_funds` | Transfer funds between Equity and FNO segments |

### Market Data
| Tool | Description |
|------|-------------|
| `get_quotes` | Real-time LTP, bid/ask, OHLC, volume |
| `get_option_chain` | Full option chain for any underlying |
| `get_historical_charts` | OHLCV candles (1min/5min/30min/1day) |
| `get_historical_charts_v2` | OHLCV candles including 1-second interval |

### Orders
| Tool | Description |
|------|-------------|
| `place_order` | Place limit/stoploss order (equity or FNO) |
| `get_order_detail` | Get detail of a specific order |
| `get_order_list` | List orders for a date range |
| `cancel_order` | Cancel a pending order |
| `modify_order` | Modify quantity, price, or other order attributes |
| `square_off` | Square off an open position |

### GTT Orders
| Tool | Description |
|------|-------------|
| `place_gtt_order` | Place a Good Till Triggered order |
| `get_gtt_order_book` | View all GTT orders |
| `cancel_gtt_order` | Cancel a GTT order |
| `modify_gtt_order` | Modify a GTT order |

### Calculators & Preview
| Tool | Description |
|------|-------------|
| `calculate_margin` | Margin required for a list of FNO positions |
| `get_margins` | Available margin for NSE/NFO |
| `calculate_limit_price` | FNO limit price and quantity calculator |
| `get_brokerage_equity` | Preview brokerage for equity orders |
| `get_brokerage_fno` | Preview brokerage for FNO orders |

### Trades
| Tool | Description |
|------|-------------|
| `get_trade_list` | List of executed trades |
| `get_trade_detail` | Detail of trades for a specific order |

---

## Important Regulatory Notes

Per SEBI circular on algorithmic trading:
- ❌ **Market orders are NOT permitted** via the Breeze API
- ✅ Only **limit orders** are allowed
- 📍 Orders must be placed from the **static IP** registered with ICICIDirect
- ⚡ Maximum **10 orders per second** (placement + cancellation + modification combined)
- 🚫 **Margin orders** and **Option Plus orders** cannot be placed via API

---

## Authentication Flow

```
AppKey + SESSION_KEY
        ↓
  CustomerDetails API
        ↓
   session_token (cached)
        ↓
  All other API calls use:
  X-AppKey + X-SessionToken + X-Checksum + X-Timestamp
```

The checksum is: `SHA256(timestamp + JSON_payload + secret_key)`

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| `401 Unauthorized` | Regenerate your SESSION_KEY (daily) |
| `403 Forbidden` | Check your IP is registered with ICICIDirect |
| `Missing credentials` error | Ensure all 3 env vars are set |
| `Rate limit` errors | Stay within 100 calls/min, 5000 calls/day |

---

## File Structure

```
breeze-mcp-server/
├── index.js          # Main MCP server
├── package.json
└── README.md
```
