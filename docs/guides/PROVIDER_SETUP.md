# Setting up a provider

A **provider** is the service (or program) that runs the AI model. Karigar is the worker; the provider is the brain you plug in.

The addresses and model names below are Karigar's presets, read from each provider's documentation on 2026-12-08. **Model names, free tiers and web pages change.** If a name is refused, check the provider's page and type the current one. The steps on other companies' websites and programs were not tried by us.

## The steps, for any provider

1. In the Karigar chat press **Settings** (or run `Karigar: Open Settings`).
2. Under **Add a provider**, choose one.
3. Check **Server address** and **Model name**, paste the key if it asks for one, press **Save**. A model name is required: if the box is empty and you do not know the name yet, type anything, save, then edit the provider and press **Get model list**.
4. Press **Test connection**.

The very first time, the welcome card in the chat does the same in one go (**Save and test**). Keys are kept in your computer's secure storage, never in settings files. Never paste a key into the chat.

With several providers, **Which model does what** (on the Settings page) lets you give roles different models, for example a strong one for planning and review.

The free options come first.

## Google Gemini

- Cost: Google offers a free tier; check its current limits. On 2026-12-24 one free key was allowed 15 requests a minute on the `flash-lite` models, but only 5 a minute and 20 a day on `gemini-3.8-flash`. A small Act task took about 5 to 12 requests and a small Pipeline run about 60.
- Address: `https://generativelanguage.googleapis.com/v1beta`
- Example models: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.8-flash`, `gemini-4-hydrogen`
- Key: create one at `https://aistudio.google.com/apikey`. [Documentation](https://ai.google.dev/gemini-api/docs)
- Note: uses Google's own API format, not the OpenAI one.

## OpenRouter

- Cost: models whose name ends in `:free` cost nothing but are rate limited. One key reaches many models.
- Address: `https://openrouter.ai/api/v1`
- Example models: `openrouter/free` (OpenRouter picks a free one, so quality varies from request to request)
- Key: create one in your account on openrouter.ai. [Documentation](https://openrouter.ai/docs/api-reference/overview)
- Tip: for agent work, choose one specific model that supports tools instead of the random picker.

## Ollama (on this computer)

- Cost: free. The model runs on your computer, so nothing leaves it.
- Address: `http://localhost:11434/v1`
- Example models: `qwen3:8b`, `gpt-oss:20b`
- Key: none.
- Steps: install [Ollama](https://ollama.com), start it, download a model (`ollama pull qwen3:8b`, several gigabytes), then add the provider. [Documentation](https://docs.ollama.com/api/openai-compatibility)
- If answers ignore your request or forget what they read: Ollama may be giving the model a smaller memory ("context window") than the work needs. See Ollama's documentation for raising it.
- A modest computer can be very slow; small models often fail at editing files.

## LM Studio (on this computer)

- Cost: free, runs on your computer.
- Address: `http://localhost:1234/v1`
- Example models: none preset. Type the name of the model you loaded (or see step 3 above for reading the list).
- Key: none by default.
- Steps: in LM Studio download a model and start the local server. [Documentation](https://lmstudio.ai/docs/developer/openai-compat)

## OpenAI

- Cost: paid, your own key.
- Address: `https://api.openai.com/v1`
- Example models: `gpt-6.2-astra`, `gpt-6.2-sol`
- Key: `https://platform.openai.com/settings/organization/api-keys`. [Documentation](https://developers.openai.com/api/reference/overview)

## Anthropic

- Cost: paid, your own key.
- Address: `https://api.anthropic.com`
- Example models: `claude-opus-5-5`, `claude-sonnet-5-5`
- Key: from your account at `https://platform.claude.com`. [Documentation](https://platform.claude.com/docs/en/api/overview)

## Groq

- Hosted open models.
- Address: `https://api.groq.com/openai/v1`
- Example models: `openai/gpt-oss-120b`, `openai/gpt-oss-20b`
- Key: `https://console.groq.com/keys`. [Documentation](https://console.groq.com/docs/openai)

## DeepSeek

- Address: `https://api.deepseek.com`
- Example models: `deepseek-flash`, `deepseek-v4-pro`
- Key: `https://platform.deepseek.com/api_keys`. [Documentation](https://api-docs.deepseek.com/)

## Mistral

- Needs a Mistral plan with API access.
- Address: `https://api.mistral.ai/v1`
- Example models: `mistral-large-latest`, `mistral-small-latest`
- Key: `https://console.mistral.ai/api-keys`. [Documentation](https://docs.mistral.ai/api)
- Karigar cannot recognise a Mistral key by its shape: it is hidden in logs only when saved in Karigar.

## xAI

- Address: `https://api.x.ai/v1`
- Example models: `grok-4.7`
- Key: from your xAI account. [Documentation](https://docs.grok.com/docs)
- Type the model name yourself if the list does not load.

## Together AI

- Hosted open models.
- Address: `https://api.together.ai/v1`
- Example models: `openai/gpt-oss-120b`
- Key: `https://api.together.ai/settings/projects/~current/api-keys`. [Documentation](https://docs.together.ai/docs/openai-api-compatibility)

## Fireworks

- Address: `https://api.fireworks.ai/inference/v1`
- Example models: `accounts/fireworks/models/llama-v3p1-8b-instruct`
- Key: from your Fireworks account. [Documentation](https://docs.fireworks.ai/tools-sdks/openai-compatibility)
- Type the model name yourself if the list does not load.

## Cerebras

- Hosted open models.
- Address: `https://api.cerebras.ai/v1`
- Example models: `qwen-3.8-27b`
- Key: see `https://inference-docs.cerebras.ai/console/api-keys`. [Documentation](https://inference-docs.cerebras.ai/resources/openai)

## vLLM (your own server)

- Cost: whatever your server costs you.
- Address: `http://localhost:8000/v1` (change it to your server's)
- Example models: none preset; use the name your server serves.
- Key: none. [Documentation](https://docs.vllm.ai/en/latest/serving/online_serving/)

## Azure OpenAI

- Address: `https://YOUR-RESOURCE-NAME.openai.azure.com/openai/v1` (put your resource name in)
- Example models: none preset. The **model name is your deployment name**.
- Key: from your resource in the Azure portal. [Documentation](https://learn.microsoft.com/azure/ai-foundry/openai/api-version-lifecycle)

## Custom (OpenAI-compatible)

- Any server that speaks the OpenAI Chat Completions format.
- Address: type your server's, usually ending in `/v1`.
- Key: only if your server wants one. Add it on the Settings page, where the key box may be left empty (the welcome card insists on a key).
- An address starting with `http://` that is not on your own computer or network is not encrypted: Karigar asks before testing it.

## When it does not work

| What you see | Try |
|---|---|
| The key was refused | Paste it again; check it belongs to this provider |
| Model not found | Check the exact name; press **Get model list** |
| Cannot reach the server | Is Ollama or LM Studio running? Is the address right? |
| Too many requests | Free tiers are limited: wait, or choose another model |
| The agent only talks | Edit the provider and set **How it uses tools** to XML |

Every message Karigar shows is explained in the [error guide](../ERRORS.md).
