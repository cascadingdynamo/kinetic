import "./ok-ext.css";
import { useState } from "react";
import { KINETIC_API_VERSION } from "../../extension-api/index.js";
import { FolderIcon } from "../../look/icons.js";
import { Button } from "../../look/kit/Button.js";
import { helper } from "./helper.js";
export const ok = [KINETIC_API_VERSION, Button, FolderIcon, helper, useState];
