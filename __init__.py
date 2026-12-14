"""MiniMax H3 Grid Multi-Image Helpers - nodes for MiniMax H3 Image workflows.

Image References
    One node with a 4x4 grid of picture slots (up to 16). Add pictures with
    "+ Add images", by clicking an empty card, or by dropping files on the
    node; reorder with drag or the arrow buttons; remove with x. The grid has
    no gaps, so card N is always <Picture N> in the prompt. Its single
    "references" output goes into MiniMax H3 Image Conditioning (references)
    and Output Size.

MiniMax H3 Image Conditioning (references)
    The built-in MiniMax H3 Image Conditioning, taking the "references"
    output in place of separate image_1, image_2, ... sockets.

Output Size
    One node for the output width/height. Its size_mode list shows only the
    fields the chosen mode needs:
    - aspect ratio + megapixels -> aspect_ratio, megapixels
    - manual width x height     -> width, height
    - Picture 1 size            -> no fields; uses the first reference picture

Picture 1 for Compare (or output)
    The image_b for a Compare Images node: Picture 1 fitted into the output's
    frame so the slider lines up, or the output itself when there are no
    reference pictures.

Load Image (empty = skip)
    A Load Image node that can be left on "(none)"; it then outputs nothing.
"""
import hashlib
import json
import math

import torch

import comfy.utils
import folder_paths
from nodes import LoadImage, MAX_RESOLUTION
from comfy_api.latest import io
from comfy_extras.nodes_minimax_h3 import MiniMaxH3ImageConditioning
from comfy_extras.nodes_resolution import AspectRatio, ASPECT_RATIOS

WEB_DIRECTORY = "./web"

NONE = "(none)"
MULTIPLE = 32  # MiniMax H3 canvas grid (CANVAS_MULTIPLE in nodes_minimax_h3.py)
MP = 1024 * 1024  # 1 megapixel, as the built-in Resolution Selector counts it
MAX_MEGAPIXELS = 16.0
MAX_REFERENCES = 16

REF_GRID_WIDGET = "IMAGE_REF_GRID"  # the grid widget (web/image_references.js); value = JSON list of filenames
REFERENCES = "IMAGE_REFERENCES"  # a list of IMAGE tensors, in <Picture N> order

MODE_ASPECT = "aspect ratio + megapixels"
MODE_MANUAL = "manual width x height"
MODE_PICTURE = "Picture 1 size"


def _is_empty(image):
    return not image or image == NONE


def _snap(value):
    return max(MULTIPLE, round(value / MULTIPLE) * MULTIPLE)


def _reference_names(value):
    """The grid's JSON value -> the filenames in <Picture N> order (blanks dropped)."""
    try:
        names = json.loads(value or "[]")
    except json.JSONDecodeError:
        raise ValueError("Image References: the picture list could not be read: {!r}".format(value))
    if not isinstance(names, list):
        raise ValueError("Image References: the picture list could not be read: {!r}".format(value))
    return [str(n) for n in names if n][:MAX_REFERENCES]


class ImageReferences:
    DESCRIPTION = ("Up to 16 reference pictures in one grid. Card N is <Picture N> in the prompt. "
                   "Connect 'references' to MiniMax H3 Image Conditioning (references).")
    CATEGORY = "image"
    SEARCH_ALIASES = ["reference images", "reference pictures", "multi image", "image grid", "picture grid"]
    RETURN_TYPES = (REFERENCES,)
    RETURN_NAMES = ("references",)
    OUTPUT_TOOLTIPS = ("The pictures in the grid, in order.",)
    FUNCTION = "load"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"references": (REF_GRID_WIDGET, {"default": "[]"})}}

    def load(self, references):
        loader = LoadImage()
        return ([loader.load_image(name)[0] for name in _reference_names(references)],)

    @classmethod
    def IS_CHANGED(cls, references):
        m = hashlib.sha256()
        for name in _reference_names(references):
            m.update(name.encode("utf-8"))
            m.update(LoadImage.IS_CHANGED(name).encode("ascii"))
        return m.hexdigest()

    @classmethod
    def VALIDATE_INPUTS(cls, references):
        try:
            names = _reference_names(references)
        except ValueError as e:
            return str(e)
        missing = [n for n in names if not folder_paths.exists_annotated_filepath(n)]
        if missing:
            return "Image References: picture file(s) not found in the input folder: {}".format(", ".join(missing))
        return True


class MiniMaxH3ImageConditioningRefs:
    DESCRIPTION = ("MiniMax H3 Image Conditioning that takes the 'references' output of Image References. "
                   "With no pictures it is text-to-image; with pictures an edit of <Picture 1>.")
    CATEGORY = "model/conditioning/minimax"
    SEARCH_ALIASES = ["minimax h3 references", "minimax h3 image conditioning"]
    RETURN_TYPES = ("CONDITIONING", "LATENT")
    RETURN_NAMES = ("positive", "LATENT")
    FUNCTION = "encode"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "clip": ("CLIP",),
                "prompt": ("STRING", {"multiline": True, "dynamicPrompts": True}),
                "width": ("INT", {"default": 0, "min": 0, "max": MAX_RESOLUTION, "step": MULTIPLE,
                                  "tooltip": "0 uses the size of <Picture 1>, or 2048 without pictures."}),
                "height": ("INT", {"default": 0, "min": 0, "max": MAX_RESOLUTION, "step": MULTIPLE,
                                   "tooltip": "0 uses the size of <Picture 1>, or 2048 without pictures."}),
            },
            "optional": {
                "vae": ("VAE", {"tooltip": "The MiniMax-H3-Image VAE. Keeps faces and rooms from drifting."}),
                "references": (REFERENCES, {"tooltip": "From Image References. Card N is <Picture N>."}),
            },
        }

    def encode(self, clip, prompt, width, height, vae=None, references=None):
        images = {"image_{}".format(i): image for i, image in enumerate(references or [], start=1)}
        out = MiniMaxH3ImageConditioning.execute(clip, prompt, width, height, vae=vae, images=images or None)
        return tuple(out.args)


class ReferenceForCompare:
    DESCRIPTION = ("Picture 1 from Image References, fitted into the frame of 'image' (scaled to fit, centred, "
                   "black bars where the shapes differ) so a compare slider lines up. With no pictures it passes "
                   "'image' itself through.")
    CATEGORY = "image"
    SEARCH_ALIASES = ["compare reference", "picture 1 for compare", "before after"]
    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("image_b",)
    FUNCTION = "pick"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {"image": ("IMAGE", {"tooltip": "The generated image (the compare's image_a)."})},
            "optional": {"references": (REFERENCES, {"tooltip": "From Image References."})},
        }

    def pick(self, image, references=None):
        if not references:
            return (image,)
        ref = references[0][:1]
        h, w = image.shape[1], image.shape[2]
        rh, rw = ref.shape[1], ref.shape[2]
        scale = min(w / rw, h / rh)
        nw, nh = max(1, round(rw * scale)), max(1, round(rh * scale))
        resized = comfy.utils.common_upscale(ref.movedim(-1, 1), nw, nh, "lanczos", "disabled").movedim(1, -1)
        out = torch.zeros((1, h, w, resized.shape[3]), dtype=image.dtype, device=image.device)
        y, x = (h - nh) // 2, (w - nw) // 2
        out[:, y:y + nh, x:x + nw, :] = resized.to(device=image.device, dtype=image.dtype)
        return (out,)


def compute_size(mode, aspect_ratio=None, megapixels=None, width=None, height=None, picture=None):
    """-> (width, height, how). Every size is rounded to the 32 px canvas grid."""
    if mode == MODE_MANUAL:
        return _snap(width), _snap(height), "manual"
    if mode == MODE_PICTURE:
        if picture is None:
            raise ValueError("Output Size is set to 'Picture 1 size', but Image References has no pictures. "
                             "Add a picture, or pick another size_mode.")
        w, h = picture.shape[2], picture.shape[1]
        how = "Picture 1 ({}x{})".format(w, h)
        limit = MAX_MEGAPIXELS * MP
        if w * h > limit:
            scale = math.sqrt(limit / (w * h))
            w, h = w * scale, h * scale
            how += ", scaled down to {:g} MP".format(MAX_MEGAPIXELS)
        return _snap(w), _snap(h), how
    w_ratio, h_ratio = ASPECT_RATIOS[AspectRatio(aspect_ratio)]
    scale = math.sqrt(megapixels * MP / (w_ratio * h_ratio))
    return _snap(w_ratio * scale), _snap(h_ratio * scale), "{} at {:g} MP".format(aspect_ratio, megapixels)


class OutputSize(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="OutputSizeChooser",
            display_name="Output Size",
            category="utils",
            description="Output width/height from an aspect ratio + megapixels, a manual width x height, "
                        "or the size of Picture 1. Sizes are rounded to multiples of 32.",
            search_aliases=["image size", "resolution", "output size", "width height", "match picture size"],
            inputs=[
                io.DynamicCombo.Input("size_mode", tooltip="How the output size is chosen. "
                                      "The fields below change to match.", options=[
                    io.DynamicCombo.Option(MODE_ASPECT, [
                        io.Combo.Input("aspect_ratio", options=[r.value for r in AspectRatio],
                                       default=AspectRatio.STANDARD_V.value),
                        io.Float.Input("megapixels", default=16.0, min=0.1, max=MAX_MEGAPIXELS, step=0.01,
                                       tooltip="16 = full size, 4 = fast draft for testing prompts."),
                    ]),
                    io.DynamicCombo.Option(MODE_MANUAL, [
                        io.Int.Input("width", default=2048, min=MULTIPLE, max=MAX_RESOLUTION, step=MULTIPLE),
                        io.Int.Input("height", default=2048, min=MULTIPLE, max=MAX_RESOLUTION, step=MULTIPLE),
                    ]),
                    io.DynamicCombo.Option(MODE_PICTURE, []),
                ]),
                io.Custom(REFERENCES).Input("references", optional=True,
                                            tooltip="Used by 'Picture 1 size'. Connect Image References."),
            ],
            outputs=[io.Int.Output(display_name="width"), io.Int.Output(display_name="height")],
        )

    @classmethod
    def execute(cls, size_mode, references=None) -> io.NodeOutput:
        mode = size_mode["size_mode"]
        picture = references[0] if references else None
        w, h, how = compute_size(mode, size_mode.get("aspect_ratio"), size_mode.get("megapixels"),
                                 size_mode.get("width"), size_mode.get("height"), picture)
        print("[Output Size] {} x {} ({:.1f} MP) - {}".format(w, h, w * h / MP, how))
        return io.NodeOutput(w, h)


class LoadImageOrEmpty:
    DESCRIPTION = 'Load Image that can be left empty: set it to "(none)" and its slot is skipped.'
    CATEGORY = "image"
    SEARCH_ALIASES = ["optional image", "empty image slot", "load image or none"]
    RETURN_TYPES = ("IMAGE", "MASK")
    FUNCTION = "load_image"

    @classmethod
    def INPUT_TYPES(cls):
        files, opts = LoadImage.INPUT_TYPES()["required"]["image"]
        return {"required": {"image": ([NONE] + list(files), opts)}}

    def load_image(self, image):
        if _is_empty(image):
            return (None, None)
        return LoadImage().load_image(image)

    @classmethod
    def IS_CHANGED(cls, image):
        if _is_empty(image):
            return NONE
        return LoadImage.IS_CHANGED(image)

    @classmethod
    def VALIDATE_INPUTS(cls, image):
        if _is_empty(image):
            return True
        return LoadImage.VALIDATE_INPUTS(image)


NODE_CLASS_MAPPINGS = {
    "ImageReferencesGrid": ImageReferences,
    "MiniMaxH3ImageConditioningRefs": MiniMaxH3ImageConditioningRefs,
    "OutputSizeChooser": OutputSize,
    "ReferenceForCompare": ReferenceForCompare,
    "LoadImageOrEmpty": LoadImageOrEmpty,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "ImageReferencesGrid": "Image References",
    "MiniMaxH3ImageConditioningRefs": "MiniMax H3 Image Conditioning (references)",
    "OutputSizeChooser": "Output Size",
    "ReferenceForCompare": "Picture 1 for Compare (or output)",
    "LoadImageOrEmpty": "Load Image (empty = skip)",
}
