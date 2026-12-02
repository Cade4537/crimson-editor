import torch, torch.nn as nn, torch.nn.functional as F, sys
class SRVGG(nn.Module):
    def __init__(s, feat=64, nconv=32, up=4):
        super().__init__()
        s.up = up
        body = [nn.Conv2d(3, feat, 3, 1, 1), nn.PReLU(feat)]
        for _ in range(nconv):
            body += [nn.Conv2d(feat, feat, 3, 1, 1), nn.PReLU(feat)]
        body += [nn.Conv2d(feat, 3 * up * up, 3, 1, 1)]
        s.body = nn.ModuleList(body)
        s.ups = nn.PixelShuffle(up)
    def forward(s, x):
        out = x
        for m in s.body: out = m(out)
        return s.ups(out) + F.interpolate(x, scale_factor=s.up, mode='nearest')
m = SRVGG()
sd = torch.load(sys.argv[1], map_location='cpu')
sd = sd.get('params', sd)
m.load_state_dict(sd); m.eval()
x = torch.rand(1, 3, 64, 64)
torch.onnx.export(m, x, sys.argv[2], input_names=['input'], output_names=['output'],
  dynamic_axes={'input': {2: 'h', 3: 'w'}, 'output': {2: 'H', 3: 'W'}}, opset_version=17, dynamo=False)
print('ok')
