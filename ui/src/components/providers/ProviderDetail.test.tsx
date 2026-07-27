import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProviderDetail } from "./ProviderDetail";
import { DiscoveredModel, ProviderTypeConfig } from "./types";
import { discoverProviderModels } from "../../api/providers";

vi.mock("../../api/providers", () => ({
  discoverProviderModels: vi.fn(),
}));

const mockDiscover = vi.mocked(discoverProviderModels);

// Mirrors the shape of GET /providers/configs for the two adapters that
// exercise both branches: a remote provider with connection fields, and the
// in-process mock which has none.
const CONFIGS: ProviderTypeConfig[] = [
  {
    name: "ollama",
    label: "Ollama",
    description: "Local Ollama server.",
    type: "remote",
    supportsModelDiscovery: true,
    // Ollama flags embedders but calls a reranker a completion model, so a
    // scan can only positively identify the embedding capability.
    detectableModelTypes: ["embedding"],
    supportedModelTypes: ["embedding", "cross-encoder"],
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
      {
        modelType: "cross-encoder",
        label: "Cross-Encoder reranker (HTTP)",
        fields: [
          {
            key: "model_name",
            label: "Model",
            type: "text",
            default: "bge-reranker",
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

// One model of each kind a scan can report: flagged for a capability, answered
// but flagged for none, and never answered for at all.
const MIXED_MODELS: DiscoveredModel[] = [
  { name: "mxbai-embed-large", modelTypes: ["embedding"] },
  { name: "llama3.2:3b", modelTypes: [] },
  { name: "unprobed:latest", modelTypes: null },
];

beforeEach(() => {
  mockDiscover.mockReset();
});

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

  it("offers a scan only for provider types that can enumerate models", async () => {
    const user = userEvent.setup();
    renderDetail();
    expect(
      screen.getByRole("button", { name: /Scan for models/ })
    ).toBeInTheDocument();

    // The mock provider has no server to ask, so the control is absent rather
    // than present-and-failing.
    await user.selectOptions(screen.getByLabelText("Provider type"), "mock");
    expect(
      screen.queryByRole("button", { name: /Scan for models/ })
    ).not.toBeInTheDocument();
  });

  it("scans with the connection currently in the form", async () => {
    const user = userEvent.setup();
    mockDiscover.mockResolvedValue([]);
    renderDetail();

    const url = screen.getByLabelText(/URL/);
    await user.clear(url);
    await user.type(url, "http://host.docker.internal");
    await user.click(screen.getByRole("button", { name: /Scan for models/ }));

    // The edited, unsaved URL is what gets scanned.
    await waitFor(() =>
      expect(mockDiscover).toHaveBeenCalledWith(
        "ollama",
        expect.objectContaining({ url: "http://host.docker.internal" })
      )
    );
  });

  it("fills the model and a provider name from a scanned suggestion", async () => {
    const user = userEvent.setup();
    mockDiscover.mockResolvedValue([
      {
        name: "nomic-embed-text:latest",
        modelTypes: ["embedding"],
        description: "nomic-bert, F16",
      },
    ]);
    const onSubmit = vi.fn();
    renderDetail({ onSubmit });

    await user.click(screen.getByRole("button", { name: /Scan for models/ }));
    await user.click(await screen.findByRole("button", { name: "Use" }));

    expect(screen.getByLabelText(/Model/)).toHaveValue(
      "nomic-embed-text:latest"
    );
    // A blank name on a new provider is filled in from the model.
    expect(screen.getByLabelText(/Name/)).toHaveValue(
      "ollama-nomic-embed-text"
    );

    await user.click(screen.getByRole("button", { name: /Create provider/ }));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: "ollama-nomic-embed-text",
      modelType: "embedding",
      config: expect.objectContaining({ model_name: "nomic-embed-text:latest" }),
    });
  });

  it("keeps a name the user already typed", async () => {
    const user = userEvent.setup();
    mockDiscover.mockResolvedValue([
      { name: "nomic-embed-text:latest", modelTypes: ["embedding"] },
    ]);
    renderDetail();

    await user.type(screen.getByLabelText(/Name/), "prod-embed");
    await user.click(screen.getByRole("button", { name: /Scan for models/ }));
    await user.click(await screen.findByRole("button", { name: "Use" }));

    expect(screen.getByLabelText(/Name/)).toHaveValue("prod-embed");
  });

  it("hides models the server ruled out for the capability being configured", async () => {
    const user = userEvent.setup();
    mockDiscover.mockResolvedValue(MIXED_MODELS);
    renderDetail();

    await user.click(screen.getByRole("button", { name: /Scan for models/ }));

    // Embedding is a capability the scan can detect, so a model it did not flag
    // as an embedder is not offered for it.
    expect(await screen.findByText("mxbai-embed-large")).toBeInTheDocument();
    expect(screen.queryByText("llama3.2:3b")).not.toBeInTheDocument();
    // Never probed, so never ruled out.
    expect(screen.getByText("unprobed:latest")).toBeInTheDocument();
  });

  it("keeps unflagged models for a capability the scan cannot detect", async () => {
    const user = userEvent.setup();
    mockDiscover.mockResolvedValue(MIXED_MODELS);
    renderDetail();

    await user.click(screen.getByRole("button", { name: /Scan for models/ }));
    await screen.findByText("mxbai-embed-large");
    await user.selectOptions(screen.getByLabelText("Capability"), "cross-encoder");

    // Ollama cannot flag a reranker, so its silence rules nothing out here —
    // but a model it positively calls an embedder is still dropped.
    expect(screen.getByText("llama3.2:3b")).toBeInTheDocument();
    expect(screen.getByText("unprobed:latest")).toBeInTheDocument();
    expect(screen.queryByText("mxbai-embed-large")).not.toBeInTheDocument();
    // Switching capability re-filters what was already scanned.
    expect(mockDiscover).toHaveBeenCalledTimes(1);
  });

  it("applies a scanned model under the capability being configured", async () => {
    const user = userEvent.setup();
    mockDiscover.mockResolvedValue(MIXED_MODELS);
    renderDetail();

    await user.selectOptions(screen.getByLabelText("Capability"), "cross-encoder");
    await user.click(screen.getByRole("button", { name: /Scan for models/ }));
    await screen.findByText("llama3.2:3b");
    await user.click(screen.getAllByRole("button", { name: "Use" })[0]);

    expect(screen.getByLabelText(/Model/)).toHaveValue("llama3.2:3b");
  });

  it("reports a failed scan without touching the form", async () => {
    const user = userEvent.setup();
    mockDiscover.mockRejectedValue(
      new Error("Request failed (502): Could not reach the Ollama server")
    );
    renderDetail();

    await user.click(screen.getByRole("button", { name: /Scan for models/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Could not reach the Ollama server/
    );
    expect(screen.getByLabelText(/Model/)).toHaveValue("nomic-embed-text");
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
