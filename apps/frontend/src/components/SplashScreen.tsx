import Image from "next/image";

/** Ouverture de l'app installée : la ligne se trace, puis laisse la place. */
export default function SplashScreen() {
  return (
    <div className="uf-splash" aria-hidden="true">
      <Image
        src="/assets/urbanflow/brand/urbanflow-pictogramme.svg"
        alt=""
        width={96}
        height={96}
        priority
        className="dark:brightness-150"
      />
      <span className="uf-splash-line" />
    </div>
  );
}
