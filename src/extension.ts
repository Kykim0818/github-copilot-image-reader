import * as vscode from "vscode";
import * as fs from "fs";

const PARTICIPANT_ID = "copilot-image-reader.image-analyst";

export function activate(context: vscode.ExtensionContext) {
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

    // Select all available Copilot models
    const allModels = await vscode.lm.selectChatModels({
      vendor: "copilot",
    });

    // Prefer vision-capable models
    const preferredFamilies = [
      "gpt-4o",
      "claude-3.5-sonnet",
      "claude-sonnet",
      "o1",
      "gpt-4",
    ];
    let model = null;

    for (const family of preferredFamilies) {
      const candidates = allModels.filter((m) =>
        m.family.toLowerCase().includes(family.toLowerCase()),
      );
      if (candidates.length > 0) {
        model = candidates[0];
        break;
      }
    }

    // Fallback to first available model
    if (!model && allModels.length > 0) {
      model = allModels[0];
    }

    if (!model) {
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
            vscode.LanguageModelDataPart.image(imageData, imageObj.mimeType)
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

    try {
      const chatResponse = await model.sendRequest(
        messages,
        {
          justification:
            "Analyzing images attached by the user to provide code generation and explanation",
        },
        token,
      );

      for await (const fragment of chatResponse.text) {
        stream.markdown(fragment);
      }
    } catch (sendError) {
      // Try alternative model if the first one fails (e.g., doesn't support images)
      if (allModels.length > 1) {
        const alternativeModel = allModels.find((m) => m.id !== model.id);
        if (alternativeModel) {
          stream.markdown(`*Switching to alternative model...*\n\n`);

          const chatResponse = await alternativeModel.sendRequest(
            messages,
            {
              justification:
                "Analyzing images attached by the user to provide code generation and explanation",
            },
            token,
          );

          for await (const fragment of chatResponse.text) {
            stream.markdown(fragment);
          }
          return { metadata: { command: "" } };
        }
      }
      throw sendError;
    }

    return { metadata: { command: "" } };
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
    return { metadata: { command: "" } };
  }
};

export function deactivate() {}
