import * as vscode from "vscode";
import * as fs from "fs";

const PARTICIPANT_ID = "copilot-image-reader.image-analyst";
const LAST_SUCCESS_MODEL_KEY = "lastSuccessfulVisionModelId";

let extensionContext: vscode.ExtensionContext;

export function activate(context: vscode.ExtensionContext) {
  extensionContext = context;

  const participant = vscode.chat.createChatParticipant(
    PARTICIPANT_ID,
    handler,
  );

  participant.iconPath = new vscode.ThemeIcon("file-media");
  context.subscriptions.push(participant);
}

const handler: vscode.ChatRequestHandler = async (
  request: vscode.ChatRequest,
  context: vscode.ChatContext,
  stream: vscode.ChatResponseStream,
  token: vscode.CancellationToken,
): Promise<vscode.ChatResult> => {
  try {
    // Find image attachments from references
    const imageAttachments = request.references.filter((ref) => {
      // Check for image object with mimeType property
      if (
        ref.value &&
        typeof ref.value === "object" &&
        "mimeType" in ref.value
      ) {
        const mimeType = (ref.value as any).mimeType;
        return typeof mimeType === "string" && mimeType.startsWith("image/");
      }

      // Check for Uri with image extension
      if (ref.value instanceof vscode.Uri) {
        const path = ref.value.fsPath.toLowerCase();
        return (
          path.endsWith(".png") ||
          path.endsWith(".jpg") ||
          path.endsWith(".jpeg") ||
          path.endsWith(".gif") ||
          path.endsWith(".webp") ||
          path.endsWith(".bmp")
        );
      }

      return false;
    });

    if (imageAttachments.length === 0) {
      stream.markdown(
        "⚠️ Please attach an image to analyze.\n\n" +
          "You can drag and drop an image file or use the attachment button (📎) in the chat.",
      );
      return { metadata: { command: "" } };
    }

    // Use the model selected by the user in the Chat UI first,
    // then fall back to other available models if needed.
    const userModel = request.model;

    // Also gather all available Copilot models for fallback
    const allModels = await vscode.lm.selectChatModels({
      vendor: "copilot",
    });

    // Build ordered list of models to try:
    // 1. GPT-4o (currently the most reliable vision-capable model on Copilot)
    // 2. User's selected model (from Chat UI)
    // 3. Other known vision-capable families
    // 4. Any remaining models
    //
    // Note: Most models on Copilot's backend don't have vision enabled yet,
    // even if they natively support it (e.g., Claude, Gemini).
    // GPT-4o is currently the only reliably vision-enabled deployment.

    const modelsToTry: vscode.LanguageModelChat[] = [];
    const addModel = (m: vscode.LanguageModelChat) => {
      if (!modelsToTry.some((existing) => existing.id === m.id)) {
        modelsToTry.push(m);
      }
    };

    // 0. Prioritize last successfully used model (remembered from previous calls)
    const lastSuccessModelId = extensionContext.globalState.get<string>(
      LAST_SUCCESS_MODEL_KEY,
    );
    if (lastSuccessModelId) {
      const lastModel = allModels.find((m) => m.id === lastSuccessModelId);
      if (lastModel) {
        addModel(lastModel);
      }
    }

    // 1. Prioritize GPT-4o (exact match, exclude mini/nano variants)
    const gpt4oExact = allModels.filter(
      (m) =>
        m.family.toLowerCase() === "gpt-4o" ||
        (m.family.toLowerCase().startsWith("gpt-4o") &&
          !m.family.toLowerCase().includes("mini")),
    );
    for (const m of gpt4oExact) {
      addModel(m);
    }

    // 2. User's selected model
    addModel(userModel);

    // 3. Other potentially vision-capable families (as Copilot enables them)
    const otherFamilies = [
      "gpt-4.1",
      "gpt-4o-mini",
      "claude-sonnet-4",
      "claude-3.5-sonnet",
      "claude-sonnet",
      "gemini",
      "o4-mini",
      "o3",
      "o1",
    ];

    for (const family of otherFamilies) {
      const candidates = allModels.filter((m) =>
        m.family.toLowerCase().includes(family.toLowerCase()),
      );
      for (const c of candidates) {
        addModel(c);
      }
    }

    // 4. Any remaining models
    for (const m of allModels) {
      addModel(m);
    }

    if (modelsToTry.length === 0) {
      stream.markdown(
        "⚠️ No language models are available. Please ensure you have GitHub Copilot subscription.",
      );
      return { metadata: { command: "" } };
    }

    // Prepare message with text and images
    const messageParts: Array<
      vscode.LanguageModelTextPart | vscode.LanguageModelDataPart
    > = [];

    const userPrompt =
      request.prompt ||
      "Please analyze this image and describe what you see in detail.";
    messageParts.push(new vscode.LanguageModelTextPart(userPrompt));

    // Process image attachments
    for (const attachment of imageAttachments) {
      // Handle image object with mimeType and data
      if (
        attachment.value &&
        typeof attachment.value === "object" &&
        "mimeType" in attachment.value
      ) {
        try {
          const imageObj = attachment.value as any;

          // Get image data (might be a function or property)
          let imageData: Uint8Array;
          if (typeof imageObj.data === "function") {
            imageData = await imageObj.data();
          } else {
            imageData = imageObj.data;
          }

          // Add image to message
          messageParts.push(
            vscode.LanguageModelDataPart.image(imageData, imageObj.mimeType),
          );

          // Show reference in chat
          if (imageObj.reference instanceof vscode.Uri) {
            stream.reference(imageObj.reference);
          }
        } catch (error) {
          stream.markdown(
            `⚠️ Failed to process image: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
      }
      // Handle Uri-based attachments (fallback for file paths)
      else if (attachment.value instanceof vscode.Uri) {
        try {
          const imageData = await fs.promises.readFile(attachment.value.fsPath);

          const ext = attachment.value.fsPath.toLowerCase().split(".").pop();
          const mimeType =
            ext === "jpg" || ext === "jpeg"
              ? "image/jpeg"
              : ext === "png"
                ? "image/png"
                : ext === "gif"
                  ? "image/gif"
                  : ext === "webp"
                    ? "image/webp"
                    : ext === "bmp"
                      ? "image/bmp"
                      : "image/jpeg";

          messageParts.push(
            vscode.LanguageModelDataPart.image(
              new Uint8Array(imageData),
              mimeType,
            ),
          );

          stream.reference(attachment.value);
        } catch (error) {
          stream.markdown(
            `⚠️ Failed to read image: ${attachment.value.fsPath}\n`,
          );
        }
      }
    }

    const messages = [vscode.LanguageModelChatMessage.User(messageParts)];
    stream.progress("Analyzing image...");

    // Try each model silently until one succeeds
    let lastError: unknown = null;
    let succeededModel: vscode.LanguageModelChat | null = null;

    for (let i = 0; i < modelsToTry.length; i++) {
      const currentModel = modelsToTry[i];
      try {
        const chatResponse = await currentModel.sendRequest(
          messages,
          {
            justification:
              "Analyzing images attached by the user to provide code generation and explanation",
          },
          token,
        );

        // If we had to fall back to a different model, show a brief note
        if (i > 0) {
          stream.markdown(`*Used model: ${currentModel.name}*\n\n`);
        }

        for await (const fragment of chatResponse.text) {
          stream.markdown(fragment);
        }

        succeededModel = currentModel;

        // Remember successful model for next time
        extensionContext.globalState.update(
          LAST_SUCCESS_MODEL_KEY,
          currentModel.id,
        );

        return { metadata: { command: "" } };
      } catch (err) {
        lastError = err;
        // If cancellation was requested, stop immediately
        if (token.isCancellationRequested) {
          throw err;
        }
        // Log silently and try the next model
        console.warn(
          `[copilot-image-reader] Model "${currentModel.name}" (${currentModel.family}) failed:`,
          err,
        );
        continue;
      }
    }

    // All models failed
    throw lastError ?? new Error("No model could process the image request.");
  } catch (error) {
    if (error instanceof vscode.LanguageModelError) {
      stream.markdown(
        `\n\n⚠️ Language Model Error: ${error.message}\n\nCode: ${error.code}`,
      );
      if (error.cause) {
        stream.markdown(`\nCause: ${error.cause}`);
      }
    } else {
      stream.markdown(
        `\n\n⚠️ Error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // Show available models for debugging
    try {
      const debugModels = await vscode.lm.selectChatModels({
        vendor: "copilot",
      });
      const modelList = debugModels
        .map((m) => `- ${m.name} (family: ${m.family}, id: ${m.id})`)
        .join("\n");
      stream.markdown(
        `\n\n<details><summary>Available models (${debugModels.length})</summary>\n\n${modelList}\n\n</details>`,
      );
    } catch {
      // ignore
    }

    return { metadata: { command: "" } };
  }
};

export function deactivate() {}
