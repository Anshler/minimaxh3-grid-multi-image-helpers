# MiniMax H3 Grid Multi-Image Helpers

ComfyUI nodes that make MiniMax H3 Image editing with reference pictures easier:

- **Image References**: up to 16 reference pictures in one node, shown as a 4x4 grid.
- **Output Size**: picks the output size by aspect ratio and megapixels, by exact width and height, or from Picture 1.
- **Picture 1 for Compare (or output)**: lets you compare the result with Picture 1 on a before/after slider.

An example workflow for 8 GB graphics cards is included. It's based on [vyrekai's MiniMax H3 Image workflows](https://huggingface.co/vyrekai/minimax-h3-image-comfyui-workflows) (see [Credits](#credits)).

<!-- SCREENSHOT: save your screenshot as docs/screenshot.png, or replace the line below with one pasted on GitHub -->
<img width="903" height="692" alt="The Image References grid and the example workflow" src="https://github.com/user-attachments/assets/43de5877-4467-4163-a9e6-9ae63eb6779b" />


## Nodes

### Image References
- **Adding pictures:** use **+ Add images**, click an empty card, or drop image files onto the grid.
- **Reordering:** drag a card, or use its ◀ ▶ arrows.
- **Replacing and removing:** click a picture to replace it, or click ✕ to remove it.
- **Numbering:** the grid never has gaps, so card N is always `<Picture N>` in your prompt.
- **Output:** one `references` output carrying all the pictures in order. Connect it to the conditioning node below.

### MiniMax H3 Image Conditioning (references)
This is ComfyUI's built-in **MiniMax H3 Image Conditioning**, with a single `references` input instead of separate `image_1`, `image_2`, ... sockets.
- **With no pictures:** it runs as text-to-image.
- **With pictures:** it edits `<Picture 1>`, using the other pictures as references.

### Output Size
Choose a `size_mode`. The node shows only the fields that mode uses.

| size_mode | Fields | Result |
|---|---|---|
| aspect ratio + megapixels | aspect_ratio, megapixels | Same sizes as ComfyUI's Resolution Selector |
| manual width x height | width, height | Your exact size |
| Picture 1 size | none | Picture 1's size, scaled down to 16 MP if bigger |

Every size is rounded to a multiple of 32. For Picture 1 size, connect Image References to its `references` input.

### Picture 1 for Compare (or output)
Feeds `image_b` of an image comparer. Connect the generated image to both the comparer's `image_a` and this node's `image` input.
- **With pictures:** it outputs Picture 1, fitted into the result's frame (centred, with black bars where the shapes differ) so the slider lines up.
- **With no pictures:** it passes the result through, so the comparer shows the result on both sides.

### Load Image (empty = skip)
A Load Image node whose list starts with **(none)**. On (none) it outputs nothing, so nodes with optional image inputs skip it.

## Installing

- **ComfyUI Manager:** search for `minimaxh3-grid-multi-image-helpers`, or open the example workflow and use **Install Missing Custom Nodes**.
- **comfy-cli:** `comfy node install minimaxh3-grid-multi-image-helpers`
- **By hand:** in `ComfyUI/custom_nodes/`, run `git clone https://github.com/Anshler/minimaxh3-grid-multi-image-helpers`.

Restart ComfyUI and refresh the browser afterwards. The pack has no extra Python dependencies.

## Example workflow

`example_workflows/MiniMax H3 Image - Reference Grid (8 GB VRAM).json` appears in ComfyUI's **Templates** browser under this pack once it's installed. Its comparer is **Image Comparer** from [rgthree-comfy](https://github.com/rgthree/rgthree-comfy), which ComfyUI Manager can install for you.

It needs three model files:

| File | Folder | Size |
|---|---|---|
| `minimax_h3_image_pruned_int8_convrot.safetensors` | `models/diffusion_models` | 21 GB |
| `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` | `models/text_encoders` | 15.7 GB |
| `minimax_h3_image_vae_fp16.safetensors` | `models/vae` | 1.2 GB |

The workflow's **How to use** note explains each setting.

## Good to know

- **Your pictures aren't in shared workflows.** Added pictures are uploaded to ComfyUI's `input` folder, and the grid saves only their filenames. Anyone you share a workflow with needs the picture files too, or the cards show "missing".
- **Fewer pictures is faster.** Every reference picture slows each step; 4 or fewer is the sweet spot on 8 GB.
- **Tested setup:** ComfyUI 0.48.2 with frontend 1.61.17 on Windows, in the classic node view. The new "Nodes 2.0" view hasn't been tested.

## Credits

The example workflow is adapted from `minimax_h3_image_8gb_vram.json` in **[MiniMax H3 Image: ComfyUI workflows for 8, 12 and 16 GB VRAM](https://huggingface.co/vyrekai/minimax-h3-image-comfyui-workflows)** by [vyrekai](https://huggingface.co/vyrekai). The original model, sampler, decode and prompt-upsampler setup, and most of the *How to use* notes, are theirs.

Changes made in this version:
- The 10 separate Load Image slots are replaced by the **Image References** grid (up to 16 pictures).
- MiniMax H3 Image Conditioning is replaced by **MiniMax H3 Image Conditioning (references)**.
- The aspect-ratio, megapixel and draft-switch nodes are replaced by **Output Size**.
- A before/after compare is added: rgthree's **Image Comparer** with **Picture 1 for Compare (or output)**.
- The *How to use* note is updated to match, and the layout is rearranged.

## Licence

- **The nodes** (`__init__.py`, `web/`): GPL-3.0. See [LICENSE](LICENSE).
- **The example workflow** (`example_workflows/`): Apache-2.0, the licence of the original it's adapted from. See [example_workflows/LICENSE-Apache-2.0.txt](example_workflows/LICENSE-Apache-2.0.txt).
