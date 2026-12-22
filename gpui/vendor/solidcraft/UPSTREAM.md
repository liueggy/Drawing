# SolidCraft GPU viewport subset
Upstream: https://github.com/tangency-labs/solidcraft/tree/6cadd4bc4ecbb1de6221fe4bfca0c13580e90b8d (v0.66.0).
The shared renderer, colour code, viewport geometry and neutral CAD value/mesh types are vendored here under the included upstream licenses and notices. The SolidCore *modeling kernel* is not used.
Changes to vendored subset: restricted workspace manifests to these seven crates; removed the app_icon module (SolidCraft brand mark) and unused icon palette inputs. Drawing does not use SolidCraft branding or UI.
