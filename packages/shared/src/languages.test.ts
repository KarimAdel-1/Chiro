import { describe, expect, it } from "vitest";
import { detectLanguage } from "./languages";

describe("detectLanguage", () => {
  it.each([
    [
      "en",
      "I led the migration of the order service and we cut the deploy time in half with that change.",
    ],
    [
      "es",
      "Lideré la migración del servicio de pedidos y redujimos el tiempo de despliegue a la mitad con ese cambio.",
    ],
    [
      "fr",
      "J'ai dirigé la migration du service des commandes et nous avons réduit le temps de déploiement de moitié.",
    ],
    [
      "de",
      "Ich habe die Migration des Bestelldienstes geleitet und wir haben die Deploy-Zeit mit dieser Änderung halbiert.",
    ],
    [
      "pt",
      "Eu liderei a migração do serviço de pedidos e nós reduzimos o tempo de deploy pela metade com essa mudança.",
    ],
    [
      "it",
      "Ho guidato la migrazione del servizio ordini e abbiamo dimezzato il tempo di rilascio con questo cambiamento.",
    ],
    [
      "nl",
      "Ik heb de migratie van de orderdienst geleid en wij hebben de deploytijd met die wijziging gehalveerd.",
    ],
    ["ar", "قدت نقل خدمة الطلبات إلى قاعدة بيانات جديدة وخفضنا وقت النشر إلى النصف بهذا التغيير."],
  ])("%s", (lang, text) => {
    expect(detectLanguage(text)).toBe(lang);
  });

  it("says nothing for too little text", () => {
    expect(detectLanguage("OK, yes.")).toBeNull();
    expect(detectLanguage("")).toBeNull();
  });
});
