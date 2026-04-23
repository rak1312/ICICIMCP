#!/usr/bin/env node

/**
 * ICICIDirect Breeze API - MCP Server
 * Covers all REST API endpoints from the Breeze API documentation.
 *
 * Setup:
 *   1. Set environment variables (see README.md)
 *   2. node index.js
 *
 * Required env vars:
 *   BREEZE_APP_KEY       - Your AppKey from the Breeze API portal
 *   BREEZE_SECRET_KEY    - Your SecretKey from the Breeze API portal
 *   BREEZE_SESSION_KEY   - The API_Session from the Breeze login URL
 *                          (obtained after visiting the login URL)
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import crypto from "crypto";
import axios from "axios";

// ─── Config ──────────────────────────────────────────────────────────────────
const BASE_URL = "https://api.icicidirect.com/breezeapi/api/v1";
const APP_KEY = process.env.BREEZE_APP_KEY || "";
const SECRET_KEY = process.env.BREEZE_SECRET_KEY || "";
const SESSION_KEY = process.env.BREEZE_SESSION_KEY || ""; // API_Session from login URL

// session_token is fetched on first use and cached
let sessionToken = null;

// ─── Auth helpers ─────────────────────────────────────────────────────────────

function getTimestamp() {
  return new Date().toISOString().slice(0, 19) + ".000Z";
}

function computeChecksum(timestamp, payload, secretKey) {
  return crypto
    .createHash("sha256")
    .update(timestamp + payload + secretKey)
    .digest("hex");
}

/**
 * Fetches (and caches) the session_token from the CustomerDetails API.
 * The session_token returned here is different from the SESSION_KEY.
 */
async function getSessionToken() {
  if (sessionToken) return sessionToken;

  const response = await axios({
    method: "get",
    url: `${BASE_URL}/customerdetails`,
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({ SessionToken: SESSION_KEY, AppKey: APP_KEY }),
  });

  if (response.data?.Success?.session_token) {
    sessionToken = response.data.Success.session_token;
    return sessionToken;
  }
  throw new Error(
    "Failed to obtain session_token from CustomerDetails: " +
      JSON.stringify(response.data)
  );
}

/**
 * Build standard authenticated request headers.
 */
async function buildHeaders(payloadObj) {
  const token = await getSessionToken();
  const timestamp = getTimestamp();
  // Payload must be compact JSON (no extra spaces) for checksum
  const payloadStr = JSON.stringify(payloadObj, null, 0);
  const checksum = computeChecksum(timestamp, payloadStr, SECRET_KEY);

  return {
    headers: {
      "Content-Type": "application/json",
      "X-Checksum": `token ${checksum}`,
      "X-Timestamp": timestamp,
      "X-AppKey": APP_KEY,
      "X-SessionToken": token,
    },
    payloadStr,
  };
}

/**
 * Generic authenticated API call.
 */
async function apiCall(method, endpoint, bodyObj = {}) {
  const { headers, payloadStr } = await buildHeaders(bodyObj);
  const response = await axios({
    method,
    url: `${BASE_URL}${endpoint}`,
    headers,
    data: payloadStr,
  });
  return response.data;
}

// ─── Tool definitions ─────────────────────────────────────────────────────────

const TOOLS = [
  // ── Customer ──────────────────────────────────────────────────────────────
  {
    name: "get_customer_details",
    description:
      "Get customer details including exchange trade dates, exchange status, segments allowed, user info, and session token. Call this first to verify credentials.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },

  // ── Demat Holdings ────────────────────────────────────────────────────────
  {
    name: "get_demat_holdings",
    description:
      "Get Demat holdings - list of stocks held in the demat account including quantities and ISIN codes.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },

  // ── Funds ─────────────────────────────────────────────────────────────────
  {
    name: "get_funds",
    description:
      "Get fund details including bank balance, allocated amounts for equity/FNO/commodity/currency, amounts blocked by trades, and unallocated balance.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "set_funds",
    description:
      "Transfer funds between segments. Credit (allocate) or Debit (de-allocate) funds for Equity or FNO segment.",
    inputSchema: {
      type: "object",
      properties: {
        transaction_type: {
          type: "string",
          enum: ["Credit", "Debit"],
          description: "Credit to allocate funds, Debit to de-allocate",
        },
        amount: { type: "string", description: "Amount as numeric string" },
        segment: {
          type: "string",
          enum: ["Equity", "FNO"],
          description: "Target segment",
        },
      },
      required: ["transaction_type", "amount", "segment"],
    },
  },

  // ── Historical Charts ─────────────────────────────────────────────────────
  {
    name: "get_historical_charts",
    description:
      "Get OHLCV historical candlestick data for a stock. Supports 1minute, 5minute, 30minute, 1day intervals.",
    inputSchema: {
      type: "object",
      properties: {
        interval: {
          type: "string",
          enum: ["1minute", "5minute", "30minute", "1day"],
        },
        from_date: {
          type: "string",
          description: "ISO 8601 datetime e.g. 2025-01-01T09:15:00.000Z",
        },
        to_date: {
          type: "string",
          description: "ISO 8601 datetime e.g. 2025-01-01T15:30:00.000Z",
        },
        stock_code: { type: "string", description: "e.g. ITC, RELIND, NIFTY" },
        exchange_code: {
          type: "string",
          enum: ["NSE", "NFO"],
          description: "Exchange code",
        },
        product_type: {
          type: "string",
          enum: ["cash", "futures", "options"],
          description: "Product type",
        },
        expiry_date: {
          type: "string",
          description:
            "ISO 8601 expiry date. Required for futures/options. Optional for cash.",
        },
        right: {
          type: "string",
          enum: ["call", "put", "others"],
          description: "Required for options",
        },
        strike_price: {
          type: "string",
          description: "Strike price as string. Required for options.",
        },
      },
      required: [
        "interval",
        "from_date",
        "to_date",
        "stock_code",
        "exchange_code",
        "product_type",
      ],
    },
  },

  // ── Historical Charts v2 ──────────────────────────────────────────────────
  {
    name: "get_historical_charts_v2",
    description:
      "Get OHLCV historical data using the v2 API. Supports additional interval options including 1second.",
    inputSchema: {
      type: "object",
      properties: {
        interval: {
          type: "string",
          enum: ["1second", "1minute", "5minute", "30minute", "1day"],
        },
        from_date: { type: "string", description: "ISO 8601 datetime" },
        to_date: { type: "string", description: "ISO 8601 datetime" },
        stock_code: { type: "string" },
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        product_type: {
          type: "string",
          enum: ["cash", "futures", "options"],
        },
        expiry_date: { type: "string" },
        right: { type: "string", enum: ["call", "put", "others"] },
        strike_price: { type: "string" },
      },
      required: [
        "interval",
        "from_date",
        "to_date",
        "stock_code",
        "exchange_code",
        "product_type",
      ],
    },
  },

  // ── Margin Calculator ─────────────────────────────────────────────────────
  {
    name: "calculate_margin",
    description:
      "Calculate margin required for a list of positions in FNO segment. Useful for portfolio-level margin estimation before placing orders.",
    inputSchema: {
      type: "object",
      properties: {
        exchange_code: { type: "string", enum: ["NFO"], default: "NFO" },
        list_of_positions: {
          type: "array",
          description: "Array of position objects",
          items: {
            type: "object",
            properties: {
              strike_price: { type: "string" },
              quantity: { type: "string" },
              right: { type: "string", enum: ["call", "put", "others"] },
              product: { type: "string", enum: ["futures", "options"] },
              action: { type: "string", enum: ["buy", "sell"] },
              price: { type: "string" },
              expiry_date: { type: "string" },
              stock_code: { type: "string" },
              cover_order_flow: { type: "string", default: "N" },
              fresh_order_type: { type: "string", default: "N" },
              cover_limit_rate: { type: "string", default: "0" },
              cover_sltp_price: { type: "string", default: "0" },
              fresh_limit_rate: { type: "string", default: "0" },
              open_quantity: { type: "string", default: "0" },
            },
            required: [
              "strike_price",
              "quantity",
              "right",
              "product",
              "action",
              "price",
              "expiry_date",
              "stock_code",
            ],
          },
        },
      },
      required: ["list_of_positions", "exchange_code"],
    },
  },

  // ── Margin ────────────────────────────────────────────────────────────────
  {
    name: "get_margins",
    description:
      "Get available margin for a given exchange. Returns cash limit, allocated amount, and amounts blocked by trades.",
    inputSchema: {
      type: "object",
      properties: {
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
      },
      required: ["exchange_code"],
    },
  },

  // ── Orders ────────────────────────────────────────────────────────────────
  {
    name: "place_order",
    description:
      "Place a new limit or stoploss order on NSE/NFO. Market orders are NOT permitted as per SEBI regulations. Only limit orders are allowed.",
    inputSchema: {
      type: "object",
      properties: {
        stock_code: {
          type: "string",
          description: "Stock code e.g. ITC, NIFTY, RELIND",
        },
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        product: {
          type: "string",
          enum: ["cash", "futures", "options", "btst"],
        },
        action: { type: "string", enum: ["buy", "sell"] },
        order_type: { type: "string", enum: ["limit", "stoploss"] },
        quantity: { type: "string", description: "Number of units" },
        price: { type: "string", description: "Limit price as string" },
        validity: {
          type: "string",
          enum: ["day", "ioc"],
          description: "Day (Good Till Day) or IOC (Immediate or Cancel)",
        },
        stoploss: { type: "string", description: "Stoploss price if applicable" },
        disclosed_quantity: { type: "string", default: "0" },
        expiry_date: {
          type: "string",
          description: "ISO 8601 expiry date. Required for futures/options.",
        },
        right: {
          type: "string",
          enum: ["call", "put", "others"],
          description: "Required for options/futures",
        },
        strike_price: {
          type: "string",
          description: "Strike price. Required for options.",
        },
        user_remark: {
          type: "string",
          description:
            "Optional tag (no spaces or special characters allowed)",
        },
      },
      required: [
        "stock_code",
        "exchange_code",
        "product",
        "action",
        "order_type",
        "quantity",
        "price",
      ],
    },
  },
  {
    name: "get_order_detail",
    description: "Get details of a specific order by its order ID.",
    inputSchema: {
      type: "object",
      properties: {
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        order_id: { type: "string", description: "Order ID from order placement" },
      },
      required: ["exchange_code", "order_id"],
    },
  },
  {
    name: "get_order_list",
    description:
      "Get list of orders for a date range (max 10 days between from and to date).",
    inputSchema: {
      type: "object",
      properties: {
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        from_date: { type: "string", description: "ISO 8601 datetime" },
        to_date: { type: "string", description: "ISO 8601 datetime" },
      },
      required: ["exchange_code", "from_date", "to_date"],
    },
  },
  {
    name: "cancel_order",
    description: "Cancel a pending order by order ID.",
    inputSchema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
      },
      required: ["order_id", "exchange_code"],
    },
  },
  {
    name: "modify_order",
    description: "Modify a pending order (quantity, price, validity, etc.).",
    inputSchema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        quantity: { type: "string" },
        price: { type: "string" },
        order_type: { type: "string", enum: ["limit", "stoploss"] },
        stoploss: { type: "string" },
        validity: { type: "string", enum: ["day", "ioc"] },
        disclosed_quantity: { type: "string" },
        expiry_date: { type: "string" },
        right: { type: "string", enum: ["call", "put", "others"] },
        strike_price: { type: "string" },
      },
      required: ["order_id", "exchange_code", "quantity"],
    },
  },

  // ── Limit Price Calculator ────────────────────────────────────────────────
  {
    name: "calculate_limit_price",
    description:
      "Calculate the limit price and available quantity for an FNO order before placing it.",
    inputSchema: {
      type: "object",
      properties: {
        strike_price: { type: "string" },
        expiry_date: { type: "string" },
        underlying: { type: "string", description: "e.g. NIFTY, CNXBAN" },
        exchange_code: { type: "string", enum: ["NFO"] },
        order_flow: { type: "string", enum: ["Buy", "Sell"] },
        stop_loss_trigger: { type: "string" },
        option_type: { type: "string", enum: ["Call", "Put"] },
        source_flag: { type: "string", default: "P" },
        available_quantity: { type: "string" },
        market_type: { type: "string", default: "limit" },
        fresh_order_limit: { type: "string" },
        limit_rate: { type: "string" },
        order_reference: { type: "string" },
        product_type: { type: "string" },
      },
      required: [
        "strike_price",
        "expiry_date",
        "underlying",
        "exchange_code",
        "order_flow",
        "option_type",
        "fresh_order_limit",
      ],
    },
  },

  // ── Portfolio ─────────────────────────────────────────────────────────────
  {
    name: "get_portfolio_holdings",
    description:
      "Get portfolio holdings with realized and unrealized P&L, average price, current market price.",
    inputSchema: {
      type: "object",
      properties: {
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        from_date: { type: "string", description: "ISO 8601" },
        to_date: { type: "string", description: "ISO 8601" },
        stock_code: { type: "string", description: "Filter by stock code (optional)" },
        portfolio_type: { type: "string" },
      },
      required: ["exchange_code", "from_date", "to_date"],
    },
  },
  {
    name: "get_portfolio_positions",
    description:
      "Get current open positions in the portfolio including LTP, P&L, and position details.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },

  // ── Quotes ────────────────────────────────────────────────────────────────
  {
    name: "get_quotes",
    description:
      "Get real-time market quote (LTP, bid/ask, OHLC, volume) for a stock or derivative.",
    inputSchema: {
      type: "object",
      properties: {
        stock_code: { type: "string", description: "e.g. NIFTY, ITC" },
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        expiry_date: {
          type: "string",
          description: "ISO 8601. Use empty string for cash equity.",
        },
        product_type: {
          type: "string",
          enum: ["cash", "futures", "options", "btst"],
        },
        right: {
          type: "string",
          enum: ["call", "put", "others"],
          description: "Use 'others' for futures/cash",
        },
        strike_price: {
          type: "string",
          description: "Use '0' for futures/cash",
        },
      },
      required: [
        "stock_code",
        "exchange_code",
        "product_type",
        "right",
        "strike_price",
      ],
    },
  },

  // ── Square Off ────────────────────────────────────────────────────────────
  {
    name: "square_off",
    description:
      "Square off (close) an open position. Places a counter limit order to exit the position.",
    inputSchema: {
      type: "object",
      properties: {
        stock_code: { type: "string" },
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        quantity: { type: "string" },
        price: { type: "string", description: "Limit price for the square-off order" },
        action: { type: "string", enum: ["Buy", "Sell"] },
        order_type: { type: "string", enum: ["limit", "stoploss"] },
        validity: { type: "string", enum: ["Day", "IOC"] },
        product_type: {
          type: "string",
          enum: ["Futures", "Options", "Cash"],
        },
        expiry_date: { type: "string" },
        right: { type: "string", enum: ["Call", "Put", "Others"] },
        strike_price: { type: "string" },
        stoploss_price: { type: "string", default: "0" },
        disclosed_quantity: { type: "string", default: "0" },
        protection_percentage: { type: "string" },
        settlement_id: { type: "string" },
        margin_amount: { type: "string" },
        open_quantity: { type: "string" },
        cover_quantity: { type: "string" },
        validity_date: { type: "string" },
        alias_name: { type: "string" },
        trade_password: { type: "string" },
        source_flag: { type: "string" },
      },
      required: [
        "stock_code",
        "exchange_code",
        "quantity",
        "price",
        "action",
        "order_type",
        "validity",
        "product_type",
      ],
    },
  },

  // ── Trades ────────────────────────────────────────────────────────────────
  {
    name: "get_trade_list",
    description: "Get list of executed trades for a date range and exchange.",
    inputSchema: {
      type: "object",
      properties: {
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        from_date: { type: "string", description: "ISO 8601" },
        to_date: { type: "string", description: "ISO 8601" },
        product_type: {
          type: "string",
          enum: ["cash", "futures", "options", "btst"],
        },
        action: { type: "string", enum: ["buy", "sell"] },
        stock_code: { type: "string" },
      },
      required: ["exchange_code", "from_date", "to_date"],
    },
  },
  {
    name: "get_trade_detail",
    description: "Get execution details for a specific order.",
    inputSchema: {
      type: "object",
      properties: {
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        order_id: { type: "string" },
      },
      required: ["exchange_code", "order_id"],
    },
  },

  // ── Option Chain ──────────────────────────────────────────────────────────
  {
    name: "get_option_chain",
    description:
      "Get full option chain for an underlying (strikes, LTP, OI, bid/ask for calls and puts) for a given expiry.",
    inputSchema: {
      type: "object",
      properties: {
        stock_code: {
          type: "string",
          description: "Underlying stock code e.g. NIFTY, CNXBAN",
        },
        exchange_code: { type: "string", enum: ["NFO"] },
        product_type: { type: "string", enum: ["options"] },
        expiry_date: { type: "string", description: "ISO 8601" },
        right: { type: "string", enum: ["call", "put", "others"] },
        strike_price: {
          type: "string",
          description: "Strike price. Use '0' to get all strikes.",
        },
      },
      required: [
        "stock_code",
        "exchange_code",
        "product_type",
        "expiry_date",
        "right",
        "strike_price",
      ],
    },
  },

  // ── Preview Order / Brokerage ─────────────────────────────────────────────
  {
    name: "get_brokerage_equity",
    description:
      "Preview brokerage charges for an equity order before placing it.",
    inputSchema: {
      type: "object",
      properties: {
        stock_code: { type: "string" },
        exchange_code: { type: "string", enum: ["NSE"] },
        product: { type: "string", enum: ["cash", "btst"] },
        action: { type: "string", enum: ["buy", "sell"] },
        quantity: { type: "string" },
        price: { type: "string" },
        validity: { type: "string", enum: ["day", "ioc"] },
        disclosed_quantity: { type: "string" },
        order_type: { type: "string", enum: ["limit"] },
      },
      required: [
        "stock_code",
        "exchange_code",
        "product",
        "action",
        "quantity",
        "price",
        "order_type",
      ],
    },
  },
  {
    name: "get_brokerage_fno",
    description:
      "Preview brokerage charges for an FNO (Futures & Options) order before placing it.",
    inputSchema: {
      type: "object",
      properties: {
        stock_code: { type: "string" },
        exchange_code: { type: "string", enum: ["NFO"] },
        product: { type: "string", enum: ["futures", "options"] },
        action: { type: "string", enum: ["buy", "sell"] },
        quantity: { type: "string" },
        price: { type: "string" },
        validity: { type: "string", enum: ["day", "ioc"] },
        expiry_date: { type: "string" },
        right: { type: "string", enum: ["call", "put", "others"] },
        strike_price: { type: "string" },
        order_type: { type: "string", enum: ["limit"] },
      },
      required: [
        "stock_code",
        "exchange_code",
        "product",
        "action",
        "quantity",
        "price",
        "order_type",
        "expiry_date",
        "right",
        "strike_price",
      ],
    },
  },

  // ── GTT Orders ────────────────────────────────────────────────────────────
  {
    name: "place_gtt_order",
    description:
      "Place a Good Till Triggered (GTT) order. GTT orders are triggered when the market price crosses a specified trigger price.",
    inputSchema: {
      type: "object",
      properties: {
        stock_code: { type: "string" },
        exchange_code: { type: "string", enum: ["NSE", "NFO"] },
        product: { type: "string", enum: ["cash", "futures", "options"] },
        action: { type: "string", enum: ["buy", "sell"] },
        price_condition: {
          type: "string",
          enum: ["LTP >=", "LTP <="],
          description: "Trigger condition",
        },
        trigger_price: { type: "string" },
        target_price: { type: "string" },
        quantity: { type: "string" },
        expiry_date: { type: "string" },
        right: { type: "string", enum: ["call", "put", "others"] },
        strike_price: { type: "string" },
        validity_date: {
          type: "string",
          description: "ISO 8601 date until the GTT order remains active",
        },
        order_type: { type: "string", enum: ["limit"] },
      },
      required: [
        "stock_code",
        "exchange_code",
        "product",
        "action",
        "price_condition",
        "trigger_price",
        "target_price",
        "quantity",
        "order_type",
      ],
    },
  },
  {
    name: "get_gtt_order_book",
    description: "Get list of all placed GTT orders.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "cancel_gtt_order",
    description: "Cancel a GTT order.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "GTT order ID" },
        exchange_code: { type: "string" },
        stock_code: { type: "string" },
      },
      required: ["id", "exchange_code", "stock_code"],
    },
  },
  {
    name: "modify_gtt_order",
    description: "Modify an existing GTT order.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "GTT order ID" },
        exchange_code: { type: "string" },
        stock_code: { type: "string" },
        trigger_price: { type: "string" },
        target_price: { type: "string" },
        quantity: { type: "string" },
        validity_date: { type: "string" },
        order_type: { type: "string", enum: ["limit"] },
      },
      required: ["id", "exchange_code", "stock_code"],
    },
  },
];

// ─── Tool handler ──────────────────────────────────────────────────────────────

async function handleTool(name, args) {
  switch (name) {
    // ── Customer Details ────────────────────────────────────────────────────
    case "get_customer_details": {
      const resp = await axios({
        method: "get",
        url: `${BASE_URL}/customerdetails`,
        headers: { "Content-Type": "application/json" },
        data: JSON.stringify({ SessionToken: SESSION_KEY, AppKey: APP_KEY }),
      });
      // Cache session token on success
      if (resp.data?.Success?.session_token) {
        sessionToken = resp.data.Success.session_token;
      }
      return resp.data;
    }

    // ── Demat Holdings ──────────────────────────────────────────────────────
    case "get_demat_holdings":
      return apiCall("get", "/dematholdings", {});

    // ── Funds ───────────────────────────────────────────────────────────────
    case "get_funds":
      return apiCall("get", "/funds", {});

    case "set_funds":
      return apiCall("post", "/funds", {
        transaction_type: args.transaction_type,
        amount: args.amount,
        segment: args.segment,
      });

    // ── Historical Charts ───────────────────────────────────────────────────
    case "get_historical_charts": {
      const payload = {
        interval: args.interval,
        from_date: args.from_date,
        to_date: args.to_date,
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        product_type: args.product_type,
      };
      if (args.expiry_date) payload.expiry_date = args.expiry_date;
      if (args.right) payload.right = args.right;
      if (args.strike_price) payload.strike_price = args.strike_price;
      return apiCall("get", "/historicalcharts", payload);
    }

    case "get_historical_charts_v2": {
      const payload = {
        interval: args.interval,
        from_date: args.from_date,
        to_date: args.to_date,
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        product_type: args.product_type,
      };
      if (args.expiry_date) payload.expiry_date = args.expiry_date;
      if (args.right) payload.right = args.right;
      if (args.strike_price) payload.strike_price = args.strike_price;
      return apiCall("get", "/historicalcharts", payload); // v2 uses same endpoint
    }

    // ── Margin Calculator ───────────────────────────────────────────────────
    case "calculate_margin":
      return apiCall("post", "/margincalculator", {
        list_of_positions: args.list_of_positions,
        exchange_code: args.exchange_code || "NFO",
      });

    // ── Margins ─────────────────────────────────────────────────────────────
    case "get_margins":
      return apiCall("get", "/margin", { exchange_code: args.exchange_code });

    // ── Orders ──────────────────────────────────────────────────────────────
    case "place_order": {
      const payload = {
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        product: args.product,
        action: args.action,
        order_type: args.order_type,
        quantity: args.quantity,
        price: args.price,
      };
      if (args.validity) payload.validity = args.validity;
      if (args.stoploss) payload.stoploss = args.stoploss;
      if (args.disclosed_quantity) payload.disclosed_quantity = args.disclosed_quantity;
      if (args.expiry_date) payload.expiry_date = args.expiry_date;
      if (args.right) payload.right = args.right;
      if (args.strike_price) payload.strike_price = args.strike_price;
      if (args.user_remark) payload.user_remark = args.user_remark;
      return apiCall("post", "/order", payload);
    }

    case "get_order_detail":
      return apiCall("get", "/order", {
        exchange_code: args.exchange_code,
        order_id: args.order_id,
      });

    case "get_order_list":
      return apiCall("get", "/order", {
        exchange_code: args.exchange_code,
        from_date: args.from_date,
        to_date: args.to_date,
      });

    case "cancel_order":
      return apiCall("delete", "/order", {
        order_id: args.order_id,
        exchange_code: args.exchange_code,
      });

    case "modify_order": {
      const payload = {
        order_id: args.order_id,
        exchange_code: args.exchange_code,
        quantity: args.quantity,
      };
      if (args.price) payload.price = args.price;
      if (args.order_type) payload.order_type = args.order_type;
      if (args.stoploss) payload.stoploss = args.stoploss;
      if (args.validity) payload.validity = args.validity;
      if (args.disclosed_quantity) payload.disclosed_quantity = args.disclosed_quantity;
      if (args.expiry_date) payload.expiry_date = args.expiry_date;
      if (args.right) payload.right = args.right;
      if (args.strike_price) payload.strike_price = args.strike_price;
      return apiCall("put", "/order", payload);
    }

    // ── Limit Price Calculator ───────────────────────────────────────────────
    case "calculate_limit_price":
      return apiCall("post", "/fnolmtpriceandqtycal", {
        strike_price: args.strike_price,
        product_type: args.product_type || "",
        expiry_date: args.expiry_date,
        underlying: args.underlying,
        exchange_code: args.exchange_code,
        order_flow: args.order_flow,
        stop_loss_trigger: args.stop_loss_trigger || "0",
        option_type: args.option_type,
        source_flag: args.source_flag || "P",
        limit_rate: args.limit_rate || "",
        order_reference: args.order_reference || "",
        available_quantity: args.available_quantity || "",
        market_type: args.market_type || "limit",
        fresh_order_limit: args.fresh_order_limit,
      });

    // ── Portfolio ────────────────────────────────────────────────────────────
    case "get_portfolio_holdings": {
      const payload = {
        exchange_code: args.exchange_code,
        from_date: args.from_date || "",
        to_date: args.to_date || "",
        stock_code: args.stock_code || "",
        portfolio_type: args.portfolio_type || "",
      };
      return apiCall("get", "/portfolioholdings", payload);
    }

    case "get_portfolio_positions":
      return apiCall("get", "/portfoliopositions", {});

    // ── Quotes ───────────────────────────────────────────────────────────────
    case "get_quotes":
      return apiCall("get", "/quotes", {
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        expiry_date: args.expiry_date || "",
        product_type: args.product_type,
        right: args.right,
        strike_price: args.strike_price,
      });

    // ── Square Off ───────────────────────────────────────────────────────────
    case "square_off": {
      const payload = {
        source_flag: args.source_flag || "",
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        quantity: args.quantity,
        price: args.price,
        action: args.action,
        order_type: args.order_type,
        validity: args.validity,
        stoploss_price: args.stoploss_price || "0",
        disclosed_quantity: args.disclosed_quantity || "0",
        protection_percentage: args.protection_percentage || "",
        settlement_id: args.settlement_id || "",
        margin_amount: args.margin_amount || "",
        open_quantity: args.open_quantity || "",
        cover_quantity: args.cover_quantity || "",
        product_type: args.product_type,
        expiry_date: args.expiry_date || "",
        right: args.right || "Others",
        strike_price: args.strike_price || "0",
        validity_date: args.validity_date || "",
        alias_name: args.alias_name || "",
        trade_password: args.trade_password || "",
      };
      return apiCall("post", "/squareoff", payload);
    }

    // ── Trades ───────────────────────────────────────────────────────────────
    case "get_trade_list": {
      const payload = {
        exchange_code: args.exchange_code,
        from_date: args.from_date,
        to_date: args.to_date,
      };
      if (args.product_type) payload.product_type = args.product_type;
      if (args.action) payload.action = args.action;
      if (args.stock_code) payload.stock_code = args.stock_code;
      return apiCall("get", "/trades", payload);
    }

    case "get_trade_detail":
      return apiCall("get", "/trades", {
        exchange_code: args.exchange_code,
        order_id: args.order_id,
      });

    // ── Option Chain ─────────────────────────────────────────────────────────
    case "get_option_chain":
      return apiCall("get", "/optionchain", {
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        product_type: args.product_type,
        expiry_date: args.expiry_date,
        right: args.right,
        strike_price: args.strike_price,
      });

    // ── Brokerage Preview ─────────────────────────────────────────────────────
    case "get_brokerage_equity": {
      const payload = {
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        product: args.product,
        action: args.action,
        quantity: args.quantity,
        price: args.price,
        order_type: args.order_type,
      };
      if (args.validity) payload.validity = args.validity;
      if (args.disclosed_quantity) payload.disclosed_quantity = args.disclosed_quantity;
      return apiCall("get", "/brokerage", payload);
    }

    case "get_brokerage_fno": {
      const payload = {
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        product: args.product,
        action: args.action,
        quantity: args.quantity,
        price: args.price,
        order_type: args.order_type,
        expiry_date: args.expiry_date,
        right: args.right,
        strike_price: args.strike_price,
      };
      if (args.validity) payload.validity = args.validity;
      return apiCall("get", "/brokerage", payload);
    }

    // ── GTT Orders ────────────────────────────────────────────────────────────
    case "place_gtt_order": {
      const payload = {
        stock_code: args.stock_code,
        exchange_code: args.exchange_code,
        product: args.product,
        action: args.action,
        price_condition: args.price_condition,
        trigger_price: args.trigger_price,
        target_price: args.target_price,
        quantity: args.quantity,
        order_type: args.order_type,
      };
      if (args.expiry_date) payload.expiry_date = args.expiry_date;
      if (args.right) payload.right = args.right;
      if (args.strike_price) payload.strike_price = args.strike_price;
      if (args.validity_date) payload.validity_date = args.validity_date;
      return apiCall("post", "/gttorder", payload);
    }

    case "get_gtt_order_book":
      return apiCall("get", "/gttorder", {});

    case "cancel_gtt_order":
      return apiCall("delete", "/gttorder", {
        id: args.id,
        exchange_code: args.exchange_code,
        stock_code: args.stock_code,
      });

    case "modify_gtt_order": {
      const payload = {
        id: args.id,
        exchange_code: args.exchange_code,
        stock_code: args.stock_code,
      };
      if (args.trigger_price) payload.trigger_price = args.trigger_price;
      if (args.target_price) payload.target_price = args.target_price;
      if (args.quantity) payload.quantity = args.quantity;
      if (args.validity_date) payload.validity_date = args.validity_date;
      if (args.order_type) payload.order_type = args.order_type;
      return apiCall("put", "/gttorder", payload);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ─── MCP Server setup ─────────────────────────────────────────────────────────

const server = new Server(
  { name: "icicidirect-breeze", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  // Validate credentials exist
  if (!APP_KEY || !SECRET_KEY || !SESSION_KEY) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            error:
              "Missing credentials. Set BREEZE_APP_KEY, BREEZE_SECRET_KEY, and BREEZE_SESSION_KEY environment variables.",
            help: "Visit https://api.icicidirect.com/apiuser/login?api_key=YOUR_APP_KEY to get the session key.",
          }),
        },
      ],
      isError: true,
    };
  }

  try {
    const result = await handleTool(name, args || {});
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    const errMsg = err?.response?.data || err?.message || String(err);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ error: errMsg }, null, 2),
        },
      ],
      isError: true,
    };
  }
});

// ─── Start ────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
server.connect(transport).then(() => {
  process.stderr.write("ICICIDirect Breeze MCP server running on stdio\n");
});
