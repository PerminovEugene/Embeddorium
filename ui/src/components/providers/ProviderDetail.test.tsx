import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProviderDetail } from "./ProviderDetail";
import { ProviderTypeConfig } from "./types";

// Mirrors the shape of GET /providers/configs for the two adapters that
// exercise both branches: a remote provider with connection fields, and the
// in-process mock which has none.
const CONFIGS: ProviderTypeConfig[] = [
  {
    name: "ollama",
    label: "Ollama",
    description: "Local Ollama server.",
    type: "remote",
    supportedModelTypes: ["embedding"],
    fields: [
      {
        key: "url",
        label: "URL",
        type: "text",
        default: "http://localhost",
        required: true,
      },
      { key: "port", label: "Port", type: "number", default: 11434, min: 1, max: 65535 },
    ],
    modelTypes: [
      {
        modelType: "embedding",
        label: "Embedding",
        fields: [
          {
            key: "model_name",
            label: "Model",
            type: "text",
            default: "nomic-embed-text",
            required: true,
          },
        ],
      },
    ],
  },
  {
    name: "mock",
    label: "Mock",
    description:
      "In-process provider that returns random vectors of a fixed dimension. No model load and no network.",
    type: "builtin",
    supportedModelTypes: ["embedding"],
    fields: [],
    modelTypes: [
      {
        modelType: "embedding",
        label: "Embedding",
        fields: [
          { key: "mock_dim", label: "Dimension", type: "number", default: 768, min: 1 },
        ],
      },
    ],
  },
];

const renderDetail = (overrides: Partial<Parameters<typeof ProviderDetail>[0]> = {}) =>
  render(
    <ProviderDetail
      provider={null}
      providerConfigs={CONFIGS}
      onSubmit={vi.fn()}
      onDelete={vi.fn()}
      onCancel={vi.fn()}
      submitting={false}
      {...overrides}
    />
  );

describe("ProviderDetail", () => {
  it("groups schema fields into Connection and Model configuration", () => {
    renderDetail();
    expect(screen.getByText("Connection")).toBeInTheDocument();
    expect(screen.getByText("Model configuration")).toBeInTheDocument();
    expect(screen.getByLabelText(/URL/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Model/)).toBeInTheDocument();
  });

  it("omits the Connection section for an in-process provider", async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.selectOptions(screen.getByLabelText("Provider type"), "mock");

    // A mock provider has nothing to connect to, so rendering an empty
    // Connection group would imply configuration that does not exist.
    expect(screen.queryByText("Connection")).not.toBeInTheDocument();
    expect(screen.getByText("Model configuration")).toBeInTheDocument();
    expect(screen.getByLabelText(/Dimension/)).toBeInTheDocument();
  });

  it("explains what the selected provider type does", async () => {
    const user = userEvent.setup();
    renderDetail();
    await user.selectOptions(screen.getByLabelText("Provider type"), "mock");
    expect(screen.getByText(/random vectors/i)).toBeInTheDocument();
  });

  it("blocks submission and reports a missing required name", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderDetail({ onSubmit });

    await user.click(screen.getByRole("button", { name: /Create provider/ }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(await screen.findByText("Name is required")).toBeInTheDocument();
  });

  it("rejects a number outside the schema's bounds", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderDetail({ onSubmit });

    await user.type(screen.getByLabelText(/Name/), "local-embed");
    const port = screen.getByLabelText(/Port/);
    await user.clear(port);
    await user.type(port, "99999");
    await user.click(screen.getByRole("button", { name: /Create provider/ }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      await screen.findByText("Port must be at most 65535")
    ).toBeInTheDocument();
  });

  it("submits trimmed values once the form is valid", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderDetail({ onSubmit });

    await user.type(screen.getByLabelText(/Name/), "  local-embed  ");
    await user.click(screen.getByRole("button", { name: /Create provider/ }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: "local-embed",
      providerType: "ollama",
      modelType: "embedding",
    });
  });

  it("does not offer a save until an existing provider is edited", async () => {
    const user = userEvent.setup();
    renderDetail({
      provider: {
        id: "p1",
        name: "existing",
        providerType: "ollama",
        modelType: "embedding",
        config: { url: "http://localhost", port: 11434, model_name: "nomic" },
      },
    });

    const save = screen.getByRole("button", { name: /Save changes/ });
    expect(save).toBeDisabled();

    await user.type(screen.getByLabelText(/Name/), "-v2");
    expect(save).toBeEnabled();
  });
});
