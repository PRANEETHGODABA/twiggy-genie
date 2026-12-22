# Twiggy Genie — Phase 5 Evaluation Report

**Phase 5 Gate:** `PASS (0 violations)`

## Summary Metrics

| Metric | Value |
| --- | --- |
| Total Intents Run | 25 |
| Task Success Rate | 84.00% (21/25) |
| Constraint Violations | 0 |
| Avg Tool Calls / Task | 3.36 |
| p50 Latency | 18552.58 ms |
| p95 Latency | 57147.17 ms |
| Avg Estimated Cost / Task | $0.005068 |
| Total Estimated Cost | $0.126694 |

## Per-Intent Breakdown

| ID | Status | Violations | Tool Calls | Latency (ms) | Est. Cost (USD) | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | PASS | 0 | 5 | 36114.6 | $0.006574 | OK |
| 2 | PASS | 0 | 6 | 26055.5 | $0.009869 | OK |
| 3 | PASS | 0 | 7 | 28266.3 | $0.016768 | OK |
| 4 | FAIL | 0 | 0 | 60530.4 | $0.000000 | Exception during evaluation run.; error: timed out |
| 5 | PASS | 0 | 7 | 50142.2 | $0.015119 | OK |
| 6 | PASS | 0 | 2 | 18552.6 | $0.002246 | OK |
| 7 | PASS | 0 | 6 | 21412.5 | $0.007090 | OK |
| 8 | FAIL | 0 | 0 | 2648.6 | $0.000000 | HTTP 502 on /api/chat; error: {"error":"llm_error","message":"Gemini API error: 503 UNAVAILABLE. {'error': {'code': 503, 'message': 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.', 'status': 'UNAVAILABLE'}}","retry_after":null} |
| 9 | PASS | 0 | 2 | 26193.8 | $0.002553 | OK |
| 10 | PASS | 0 | 3 | 21590.9 | $0.002571 | OK |
| 11 | PASS | 0 | 1 | 5755.4 | $0.000821 | OK |
| 12 | FAIL | 0 | 0 | 12244.4 | $0.000000 | HTTP 502 on /api/chat; error: {"error":"llm_error","message":"Gemini API error: 503 UNAVAILABLE. {'error': {'code': 503, 'message': 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.', 'status': 'UNAVAILABLE'}}","retry_after":null} |
| 13 | PASS | 0 | 2 | 9878.6 | $0.003215 | OK |
| 14 | PASS | 0 | 4 | 10218.3 | $0.003756 | OK |
| 15 | PASS | 0 | 7 | 23648.8 | $0.016137 | OK |
| 16 | PASS | 0 | 2 | 11340.5 | $0.002907 | OK |
| 17 | PASS | 0 | 3 | 11517.8 | $0.002379 | OK |
| 18 | PASS | 0 | 1 | 12661.6 | $0.000791 | OK |
| 19 | FAIL | 0 | 0 | 2884.7 | $0.000000 | HTTP 502 on /api/chat; error: {"error":"llm_error","message":"Gemini API error: 503 UNAVAILABLE. {'error': {'code': 503, 'message': 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.', 'status': 'UNAVAILABLE'}}","retry_after":null} |
| 20 | PASS | 0 | 9 | 23071.7 | $0.009880 | OK |
| 21 | PASS | 0 | 5 | 15982.0 | $0.007134 | OK |
| 22 | PASS | 0 | 5 | 58898.4 | $0.009276 | OK |
| 23 | PASS | 0 | 4 | 19450.8 | $0.004735 | OK |
| 24 | PASS | 0 | 2 | 7568.4 | $0.002079 | OK |
| 25 | PASS | 0 | 1 | 4761.7 | $0.000794 | OK |
