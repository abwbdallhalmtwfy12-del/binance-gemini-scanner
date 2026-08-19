import express from "express";
import { GoogleGenAI } from "@google/genai";

const app = express();
app.use(express.json());
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

const ai = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;

app.get("/api/status", (req, res) => {
  res.json({
    ok: true,
    gemini: !!GEMINI_API_KEY
  });
});

app.get("/api/scan", async (req, res) => {
  try {
    const info = await fetch(
      "https://api.binance.com/api/v3/exchangeInfo"
    ).then(r => r.json());

    const symbols = info.symbols
      .filter(s =>
        s.status === "TRADING" &&
        s.quoteAsset === "USDT" &&
        s.isSpotTradingAllowed
      )
      .slice(0, 50);

    const results = [];

    for (const s of symbols) {
      const candles = await fetch(
        `https://api.binance.com/api/v3/klines?symbol=${s.symbol}&interval=15m&limit=100`
      ).then(r => r.json());

      if (!Array.isArray(candles) || candles.length < 50) continue;

      const closes = candles.map(x => Number(x[4]));
      const volumes = candles.map(x => Number(x[5]));

      const price = closes.at(-1);

      const ema = (period) => {
        const k = 2 / (period + 1);
        let value = closes[0];

        for (let i = 1; i < closes.length; i++) {
          value = closes[i] * k + value * (1 - k);
        }

        return value;
      };

      const ema20 = ema(20);
      const ema50 = ema(50);

      let gains = 0;
      let losses = 0;

      for (let i = closes.length - 14; i < closes.length; i++) {
        const change = closes[i] - closes[i - 1];
        if (change > 0) gains += change;
        else losses -= change;
      }

      const avgGain = gains / 14;
      const avgLoss = losses / 14;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      const rsi = 100 - 100 / (1 + rs);

      const avgVolume =
        volumes.slice(-20).reduce((a, b) => a + b, 0) / 20;

      let score = 0;

      if (price > ema20) score += 20;
      if (ema20 > ema50) score += 25;
      if (rsi >= 45 && rsi <= 68) score += 25;
      if (volumes.at(-1) > avgVolume) score += 20;

      if (score >= 60) {
        results.push({
          symbol: s.symbol,
          price,
          rsi: Number(rsi.toFixed(2)),
          ema20: Number(ema20.toFixed(8)),
          ema50: Number(ema50.toFixed(8)),
          score
        });
      }
    }

    results.sort((a, b) => b.score - a.score);

    res.json({
      success: true,
      count: results.length,
      results: results.slice(0, 10)
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

app.post("/api/gemini", async (req, res) => {
  try {
    if (!ai) {
      return res.status(400).json({
        success: false,
        error: "Gemini API Key غير موجود"
      });
    }

    const prompt = `
أنت محلل تداول Spot للعملات الرقمية.
حلل البيانات التالية بحذر.
لا تضمن الربح.
أعط قرارًا فقط:
BUY أو WAIT أو REJECT.

البيانات:
${JSON.stringify(req.body, null, 2)}

أعطني:
- القرار
- سبب مختصر
- درجة الثقة من 100
- نقطة الدخول المقترحة
- وقف الخسارة
- TP1
- TP2
- Risk/Reward
`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt
    });

    res.json({
      success: true,
      analysis: response.text
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
