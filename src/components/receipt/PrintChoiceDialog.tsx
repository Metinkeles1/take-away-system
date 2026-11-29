"use client";

import { Monitor, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type PrintTarget = "kasa" | "device";

// Telefon / tablet gibi dokunmatik cihaz mı? Bu cihazlarda "Yazdır" basınca
// fişin nereden çıkacağı sorulur; bilgisayarda eskisi gibi doğrudan yazdırılır.
export function isTouchDevice(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (target: PrintTarget) => void;
}

export function PrintChoiceDialog({ open, onOpenChange, onChoose }: Props) {
  const choose = (t: PrintTarget) => {
    onOpenChange(false);
    onChoose(t);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Fiş nereden çıksın?</DialogTitle>
          <DialogDescription>Kasadaki yazıcı programı açık olmalı.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button size="lg" className="h-12 justify-start" onClick={() => choose("kasa")}>
            <Monitor className="mr-2 h-5 w-5" />
            Kasa yazıcısından bas
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-12 justify-start"
            onClick={() => choose("device")}
          >
            <Smartphone className="mr-2 h-5 w-5" />
            Bu cihazdan yazdır
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
